import { createHash, randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  parseDiagnosticLocations,
  startControlledCheckProcess,
  type CapabilityBus,
  type ControlledCheckHandle,
} from '@hlhaya-porta/capability-bus';
import {
  redactSecrets,
  type CheckFailureHandoff,
  type CheckProfileSummary,
  type CheckRunSnapshot,
  type RegisterCheckProfileInput,
  type WorkspaceChecksState,
  type WorkspaceSelection,
} from '@hlhaya-porta/contracts';
import { workspaceKey } from './file-inputs.js';
import { ApiFault, type Store } from './store.js';

const profileIdSchema = z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/);

export const registerCheckProfileInput = z.strictObject({
  id: profileIdSchema,
  label: z.string().trim().min(1).max(120),
  program: z.string().min(1).max(2048).refine(path.isAbsolute),
  args: z.array(z.string().max(4096)).max(64),
  timeoutMs: z.int().min(500).max(120_000).optional(),
}) satisfies z.ZodType<RegisterCheckProfileInput>;

const runCheckInput = z.strictObject({
  profileId: profileIdSchema,
});

interface LiveCheckEntry {
  snapshot: CheckRunSnapshot;
  startedMs: number;
  handle?: ControlledCheckHandle;
}

export class CheckService {
  private runsByWorkspace = new Map<string, LiveCheckEntry[]>();
  private runsById = new Map<string, LiveCheckEntry>();

  constructor(
    private db: DatabaseSync,
    private store: Store,
    private getBus: (wsId: string) => CapabilityBus | undefined,
  ) {}

  private requireBus(wsId: string): CapabilityBus {
    const bus = this.getBus(wsId);
    if (!bus) throw new ApiFault(404, 'WORKSPACE_NOT_FOUND');
    return bus;
  }

  private workspaceSettingKey(wsId: string): string {
    return `workspace_checks:${wsId}`;
  }

  private storedProfiles(wsId: string): CheckProfileSummary[] {
    const row = this.db
      .prepare('SELECT value FROM host_settings WHERE key = ?')
      .get(this.workspaceSettingKey(wsId));
    if (!row) return [];
    try {
      const parsed = z.array(registerCheckProfileInput).parse(JSON.parse(String(row.value)));
      return parsed.map((p) => ({
        id: p.id,
        label: p.label,
        program: p.program,
        args: p.args,
        timeoutMs: p.timeoutMs ?? 45_000,
        source: 'workspace' as const,
      }));
    } catch {
      return [];
    }
  }

  profiles(wsId: string): CheckProfileSummary[] {
    const bus = this.requireBus(wsId);
    const hostProfiles: CheckProfileSummary[] = bus.checkProfileDetails().map((p) => ({
      id: p.id,
      label: p.label,
      program: p.program,
      args: p.args,
      timeoutMs: 45_000,
      source: 'host' as const,
    }));
    const hostIds = new Set(hostProfiles.map((p) => p.id));
    const userProfiles = this.storedProfiles(wsId).filter((p) => !hostIds.has(p.id));
    return [...hostProfiles, ...userProfiles];
  }

  saveProfile(wsId: string, input: RegisterCheckProfileInput): CheckProfileSummary[] {
    const bus = this.requireBus(wsId);
    if (bus.checkProfileDetails().some((h) => h.id === input.id)) {
      throw new ApiFault(409, 'HOST_PROFILE_READONLY');
    }
    let isFile = false;
    try {
      isFile = statSync(input.program).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) throw new ApiFault(400, 'EXECUTABLE_NOT_FOUND');

    const existing = this.storedProfiles(wsId).filter((p) => p.id !== input.id);
    const next: RegisterCheckProfileInput[] = [
      ...existing.map((p) => ({
        id: p.id,
        label: p.label,
        program: p.program,
        args: p.args,
        timeoutMs: p.timeoutMs,
      })),
      {
        id: input.id,
        label: input.label,
        program: input.program,
        args: input.args,
        timeoutMs: input.timeoutMs ?? 45_000,
      },
    ];
    const key = this.workspaceSettingKey(wsId);
    this.store.write(() => {
      this.db
        .prepare(
          'INSERT INTO host_settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        )
        .run(key, JSON.stringify(next));
    });
    return this.profiles(wsId);
  }

  deleteProfile(wsId: string, profileId: string): CheckProfileSummary[] {
    const bus = this.requireBus(wsId);
    if (bus.checkProfileDetails().some((h) => h.id === profileId)) {
      throw new ApiFault(409, 'HOST_PROFILE_READONLY');
    }
    const filtered = this.storedProfiles(wsId)
      .filter((p) => p.id !== profileId)
      .map((p) => ({
        id: p.id,
        label: p.label,
        program: p.program,
        args: p.args,
        timeoutMs: p.timeoutMs,
      }));
    const key = this.workspaceSettingKey(wsId);
    this.store.write(() => {
      this.db
        .prepare(
          'INSERT INTO host_settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        )
        .run(key, JSON.stringify(filtered));
    });
    return this.profiles(wsId);
  }

  private materializeSnapshot(entry: LiveCheckEntry): CheckRunSnapshot {
    if (entry.snapshot.status === 'running') {
      return {
        ...entry.snapshot,
        durationMs: Math.max(1, Date.now() - entry.startedMs),
      };
    }
    return { ...entry.snapshot };
  }

  state(wsId: string): WorkspaceChecksState {
    const profiles = this.profiles(wsId);
    const list = this.runsByWorkspace.get(wsId) ?? [];
    return {
      profiles,
      runs: list.map((e) => this.materializeSnapshot(e)),
    };
  }

  async startRun(wsId: string, profileId: string): Promise<CheckRunSnapshot> {
    const bus = this.requireBus(wsId);
    await bus.workspace.verify();
    const profile = this.profiles(wsId).find((p) => p.id === profileId);
    if (!profile) throw new ApiFault(404, 'UNKNOWN_PROFILE');

    const activeInWs = (this.runsByWorkspace.get(wsId) ?? []).filter(
      (r) => r.snapshot.status === 'running',
    );
    if (activeInWs.length >= 2) throw new ApiFault(409, 'CHECK_ALREADY_RUNNING');

    const runId = randomUUID();
    const startedMs = Date.now();
    const entry: LiveCheckEntry = {
      startedMs,
      snapshot: {
        runId,
        workspaceId: wsId,
        profileId: profile.id,
        profileLabel: profile.label,
        status: 'running',
        startedAt: new Date(startedMs).toISOString(),
        durationMs: 0,
        exitCode: null,
        output: '',
        truncated: false,
        locations: [],
      },
    };

    const handle = await startControlledCheckProcess({
      program: profile.program,
      args: profile.args,
      cwd: bus.workspace.root,
      timeoutMs: profile.timeoutMs,
      onChunk: (cleanOut, truncated) => {
        entry.snapshot.output = cleanOut;
        entry.snapshot.truncated = truncated;
        entry.snapshot.locations = parseDiagnosticLocations(cleanOut, bus.workspace.root);
      },
    });
    entry.handle = handle;

    const list = [entry, ...(this.runsByWorkspace.get(wsId) ?? [])].slice(0, 20);
    this.runsByWorkspace.set(wsId, list);
    this.runsById.set(runId, entry);

    void handle.done
      .then((res) => {
        entry.snapshot = {
          ...entry.snapshot,
          status: res.status,
          finishedAt: new Date().toISOString(),
          durationMs: res.durationMs,
          exitCode: res.exitCode,
          output: res.output,
          truncated: res.truncated,
          locations: parseDiagnosticLocations(res.output, bus.workspace.root),
        };
      })
      .catch((err: unknown) => {
        const msg = redactSecrets(err instanceof Error ? err.message : String(err)).text;
        entry.snapshot = {
          ...entry.snapshot,
          status: 'failed',
          finishedAt: new Date().toISOString(),
          durationMs: Math.max(1, Date.now() - entry.startedMs),
          exitCode: -1,
          output: (entry.snapshot.output ? entry.snapshot.output + '\n' : '') + msg,
        };
      })
      .finally(() => {
        entry.handle = undefined;
      });

    return this.materializeSnapshot(entry);
  }

  getRun(wsId: string, runId: string): CheckRunSnapshot {
    this.requireBus(wsId);
    const entry = this.runsById.get(runId);
    if (!entry || entry.snapshot.workspaceId !== wsId) throw new ApiFault(404, 'CHECK_RUN_NOT_FOUND');
    return this.materializeSnapshot(entry);
  }

  async cancelRun(wsId: string, runId: string): Promise<CheckRunSnapshot> {
    this.requireBus(wsId);
    const entry = this.runsById.get(runId);
    if (!entry || entry.snapshot.workspaceId !== wsId) throw new ApiFault(404, 'CHECK_RUN_NOT_FOUND');
    if (entry.handle) {
      await entry.handle.cancel();
    }
    return this.materializeSnapshot(entry);
  }

  async runAndWait(wsId: string, profileId: string, signal?: AbortSignal): Promise<CheckRunSnapshot> {
    const initial = await this.startRun(wsId, profileId);
    const entry = this.runsById.get(initial.runId)!;
    if (signal) {
      const onAbort = () => {
        void entry.handle?.cancel();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        await entry.handle?.done;
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    } else {
      await entry.handle?.done;
    }
    return this.materializeSnapshot(entry);
  }

  async buildFailureHandoff(wsId: string, runId: string): Promise<CheckFailureHandoff> {
    const bus = this.requireBus(wsId);
    await bus.workspace.verify();
    const snap = this.getRun(wsId, runId);
    if (snap.status === 'running' || snap.status === 'passed') {
      throw new ApiFault(409, 'CHECK_NOT_FAILED');
    }

    const selections: WorkspaceSelection[] = [];
    const seenFiles = new Set<string>();
    for (const loc of snap.locations) {
      if (selections.length >= 4) break;
      const key = `${loc.relativePath}:${loc.line}`;
      if (seenFiles.has(key)) continue;
      seenFiles.add(key);
      try {
        const bytes = await bus.workspace.readBytes(loc.relativePath, true, 1024 * 1024);
        if (!bytes) continue;
        const text = bytes.toString('utf8');
        const totalLines = text.split(/\r\n|\r|\n/).length;
        const startLine = Math.max(1, Math.min(loc.line, totalLines) - 4);
        const endLine = Math.min(totalLines, Math.max(1, loc.line) + 4);
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        selections.push({
          workspaceId: wsId,
          relativePath: loc.relativePath,
          startLine,
          endLine,
          sha256,
        });
      } catch {
        // 忽略超限或非 UTF-8 文件，仅保留日志摘要
      }
    }

    const tailLines = snap.output
      .trim()
      .split('\n')
      .slice(-36)
      .join('\n')
      .slice(-2400);
    const scrubbedTail = redactSecrets(tailLines).text;
    const statusDesc =
      snap.status === 'timed_out' ? '执行超时' : `退出码 ${snap.exitCode ?? 'unknown'}`;

    const promptText = [
      `工作区检查「${snap.profileLabel}」未通过（${statusDesc}，耗时 ${snap.durationMs}ms）。请结合附带的受控源码选区定位根因并提交最小修复：`,
      '',
      '```text',
      scrubbedTail || '（无标准错误输出）',
      '```',
    ].join('\n');

    return {
      runId: snap.runId,
      workspaceId: wsId,
      workspaceRoot: bus.workspace.root,
      profileLabel: snap.profileLabel,
      promptText,
      selections,
    };
  }

  async close(): Promise<void> {
    const active = [...this.runsById.values()].filter((e) => e.handle);
    await Promise.allSettled(active.map((e) => e.handle!.cancel()));
  }

  async route(
    req: IncomingMessage,
    url: URL,
    parseBody: <T>(req: IncomingMessage, schema: z.ZodType<T>) => Promise<T>,
  ): Promise<{ status: number; data: unknown } | undefined> {
    const parts = url.pathname.split('/');
    // /api/workspaces/:wsId/checks[...]
    if (parts[1] !== 'api' || parts[2] !== 'workspaces' || parts[4] !== 'checks') return undefined;
    const wsParsed = workspaceKey.safeParse(parts[3]);
    if (!wsParsed.success) throw new ApiFault(400, 'INVALID_REQUEST');
    const wsId = wsParsed.data;
    const method = req.method;

    if (parts.length === 5 && method === 'GET') {
      return { status: 200, data: this.state(wsId) };
    }
    if (parts.length === 6 && parts[5] === 'profiles' && method === 'POST') {
      const body = await parseBody(req, registerCheckProfileInput);
      return { status: 200, data: this.saveProfile(wsId, body) };
    }
    if (parts.length === 8 && parts[5] === 'profiles' && parts[7] === 'delete' && method === 'POST') {
      const pid = profileIdSchema.safeParse(decodeURIComponent(parts[6] ?? ''));
      if (!pid.success) throw new ApiFault(400, 'INVALID_REQUEST');
      await parseBody(req, z.strictObject({}));
      return { status: 200, data: this.deleteProfile(wsId, pid.data) };
    }
    if (parts.length === 6 && parts[5] === 'run' && method === 'POST') {
      const body = await parseBody(req, runCheckInput);
      return { status: 201, data: await this.startRun(wsId, body.profileId) };
    }
    if (parts.length === 7 && parts[5] === 'runs' && method === 'GET') {
      const rid = z.uuid().safeParse(parts[6]);
      if (!rid.success) throw new ApiFault(400, 'INVALID_REQUEST');
      return { status: 200, data: this.getRun(wsId, rid.data) };
    }
    if (parts.length === 8 && parts[5] === 'runs' && parts[7] === 'cancel' && method === 'POST') {
      const rid = z.uuid().safeParse(parts[6]);
      if (!rid.success) throw new ApiFault(400, 'INVALID_REQUEST');
      await parseBody(req, z.strictObject({}));
      return { status: 200, data: await this.cancelRun(wsId, rid.data) };
    }
    if (parts.length === 8 && parts[5] === 'runs' && parts[7] === 'handoff' && method === 'POST') {
      const rid = z.uuid().safeParse(parts[6]);
      if (!rid.success) throw new ApiFault(400, 'INVALID_REQUEST');
      await parseBody(req, z.strictObject({}));
      return { status: 200, data: await this.buildFailureHandoff(wsId, rid.data) };
    }
    throw new ApiFault(404, 'NOT_FOUND');
  }
}
