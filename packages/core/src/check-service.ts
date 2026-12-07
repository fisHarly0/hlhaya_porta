import { createHash, randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  detectCommandRiskHints,
  parseDiagnosticLocations,
  resolveAdHocShell,
  startControlledCheckProcess,
  type CapabilityBus,
  type ControlledCheckHandle,
} from '@hlhaya-porta/capability-bus';
import {
  redactSecrets,
  type CheckFailureHandoff,
  type CheckProfileSummary,
  type CheckRunSnapshot,
  type CheckTerminalEvent,
  type RegisterCheckProfileInput,
  type StartTerminalCommandInput,
  type WorkspaceChecksState,
  type WorkspaceSelection,
  type WriteCheckStdinInput,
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

export const startTerminalCommandInput = z.strictObject({
  command: z.string().trim().min(1).max(8192),
  cwd: z.string().max(1024).optional(),
  timeoutMs: z.int().min(1000).max(180_000).optional(),
  confirmedHighRisk: z.boolean().optional(),
}) satisfies z.ZodType<StartTerminalCommandInput>;

export const writeCheckStdinInput = z.strictObject({
  input: z.string().max(16_384).optional(),
  close: z.boolean().optional(),
}) satisfies z.ZodType<WriteCheckStdinInput>;

interface LiveCheckEntry {
  snapshot: CheckRunSnapshot;
  startedMs: number;
  seq: number;
  handle?: ControlledCheckHandle;
  subscribers: Set<(ev: CheckTerminalEvent) => void>;
  sseResponses: Set<ServerResponse>;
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

  private broadcast(entry: LiveCheckEntry, ev: CheckTerminalEvent) {
    for (const sub of [...entry.subscribers]) {
      try {
        sub(ev);
      } catch {
        entry.subscribers.delete(sub);
      }
    }
  }

  private async launchManagedRun(opts: {
    wsId: string;
    bus: CapabilityBus;
    profileId: string;
    profileLabel: string;
    program: string;
    args: string[];
    cwd: string;
    timeoutMs: number;
    interactive: boolean;
    preserveAnsiColors: boolean;
    adHocCommand?: string;
    relativeCwd?: string;
    riskHints?: string[];
  }): Promise<CheckRunSnapshot> {
    const activeInWs = (this.runsByWorkspace.get(opts.wsId) ?? []).filter(
      (r) => r.snapshot.status === 'running',
    );
    if (activeInWs.length >= 2) throw new ApiFault(409, 'CHECK_ALREADY_RUNNING');

    const runId = randomUUID();
    const startedMs = Date.now();
    const entry: LiveCheckEntry = {
      startedMs,
      seq: 0,
      subscribers: new Set(),
      sseResponses: new Set(),
      snapshot: {
        runId,
        workspaceId: opts.wsId,
        profileId: opts.profileId,
        profileLabel: opts.profileLabel,
        status: 'running',
        startedAt: new Date(startedMs).toISOString(),
        durationMs: 0,
        exitCode: null,
        output: '',
        ansiOutput: '',
        interactive: opts.interactive,
        stdinOpen: opts.interactive,
        ...(opts.adHocCommand ? { adHocCommand: opts.adHocCommand } : {}),
        ...(opts.relativeCwd ? { relativeCwd: opts.relativeCwd } : {}),
        ...(opts.riskHints?.length ? { riskHints: opts.riskHints } : {}),
        truncated: false,
        locations: [],
      },
    };

    const handle = await startControlledCheckProcess({
      program: opts.program,
      args: opts.args,
      cwd: opts.cwd,
      timeoutMs: opts.timeoutMs,
      interactive: opts.interactive,
      preserveAnsiColors: opts.preserveAnsiColors,
      onStreamChunk: (chunk) => {
        entry.snapshot.output = chunk.snapshotOutput;
        entry.snapshot.ansiOutput = chunk.snapshotAnsi;
        entry.snapshot.truncated = chunk.truncated;
        entry.snapshot.locations = parseDiagnosticLocations(
          chunk.snapshotOutput,
          opts.bus.workspace.root,
        );
        entry.snapshot.stdinOpen = entry.handle?.isStdinOpen() ?? false;
        this.broadcast(entry, {
          type: 'chunk',
          runId,
          seq: ++entry.seq,
          stream: chunk.stream,
          text: chunk.text,
          ansi: chunk.ansi,
          truncated: chunk.truncated,
          locations: entry.snapshot.locations,
        });
      },
    });
    entry.handle = handle;

    const list = [entry, ...(this.runsByWorkspace.get(opts.wsId) ?? [])].slice(0, 20);
    this.runsByWorkspace.set(opts.wsId, list);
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
          ansiOutput: res.ansiOutput,
          stdinOpen: false,
          truncated: res.truncated,
          locations: parseDiagnosticLocations(res.output, opts.bus.workspace.root),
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
          stdinOpen: false,
          output: (entry.snapshot.output ? entry.snapshot.output + '\n' : '') + msg,
          ansiOutput: ((entry.snapshot.ansiOutput ?? entry.snapshot.output)
            ? (entry.snapshot.ansiOutput ?? entry.snapshot.output) + '\n'
            : '') + msg,
        };
      })
      .finally(() => {
        entry.handle = undefined;
        this.broadcast(entry, { type: 'done', snapshot: this.materializeSnapshot(entry) });
        for (const r of [...entry.sseResponses]) {
          if (!r.writableEnded) r.end();
        }
        entry.sseResponses.clear();
        entry.subscribers.clear();
      });

    return this.materializeSnapshot(entry);
  }

  async startRun(wsId: string, profileId: string): Promise<CheckRunSnapshot> {
    const bus = this.requireBus(wsId);
    await bus.workspace.verify();
    const profile = this.profiles(wsId).find((p) => p.id === profileId);
    if (!profile) throw new ApiFault(404, 'UNKNOWN_PROFILE');

    return this.launchManagedRun({
      wsId,
      bus,
      profileId: profile.id,
      profileLabel: profile.label,
      program: profile.program,
      args: profile.args,
      cwd: bus.workspace.root,
      timeoutMs: profile.timeoutMs,
      interactive: false,
      preserveAnsiColors: false,
    });
  }

  async startTerminal(wsId: string, input: StartTerminalCommandInput): Promise<CheckRunSnapshot> {
    const bus = this.requireBus(wsId);
    await bus.workspace.verify();
    if (this.store.extensionSettings.safe()) {
      throw new ApiFault(409, 'SAFE_MODE');
    }
    const relCwd =
      input.cwd?.trim().replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '') ?? '';
    const runCwd = relCwd
      ? await bus.workspace.locate(relCwd, { directory: true })
      : bus.workspace.root;
    const riskHints = detectCommandRiskHints(input.command);
    if (riskHints.length > 0 && !input.confirmedHighRisk) {
      throw new ApiFault(409, 'HIGH_RISK_CONFIRMATION_REQUIRED');
    }
    const shell = resolveAdHocShell(input.command);
    return this.launchManagedRun({
      wsId,
      bus,
      profileId: 'ad-hoc',
      profileLabel: input.command.slice(0, 48),
      program: shell.program,
      args: shell.args,
      cwd: runCwd,
      timeoutMs: input.timeoutMs ?? 60_000,
      interactive: true,
      preserveAnsiColors: true,
      adHocCommand: input.command,
      ...(relCwd ? { relativeCwd: relCwd } : {}),
      riskHints,
    });
  }

  writeStdin(wsId: string, runId: string, body: WriteCheckStdinInput): CheckRunSnapshot {
    this.requireBus(wsId);
    const entry = this.runsById.get(runId);
    if (!entry || entry.snapshot.workspaceId !== wsId) throw new ApiFault(404, 'CHECK_RUN_NOT_FOUND');
    if (entry.snapshot.adHocCommand && this.store.extensionSettings.safe()) {
      throw new ApiFault(409, 'SAFE_MODE');
    }
    if (entry.snapshot.status !== 'running' || !entry.handle || !entry.handle.isStdinOpen()) {
      throw new ApiFault(409, 'STDIN_CLOSED');
    }
    if (body.input !== undefined && body.input.length > 0) {
      entry.handle.writeStdin(body.input);
    }
    if (body.close) {
      entry.handle.closeStdin();
      entry.snapshot.stdinOpen = false;
      this.broadcast(entry, { type: 'snapshot', snapshot: this.materializeSnapshot(entry) });
    }
    return this.materializeSnapshot(entry);
  }

  streamRunEvents(wsId: string, runId: string, req: IncomingMessage, res: ServerResponse): void {
    const wsParsed = workspaceKey.safeParse(wsId);
    const rid = z.uuid().safeParse(runId);
    if (!wsParsed.success || !rid.success) throw new ApiFault(400, 'INVALID_REQUEST');
    this.requireBus(wsParsed.data);
    const entry = this.runsById.get(rid.data);
    if (!entry || entry.snapshot.workspaceId !== wsParsed.data) {
      throw new ApiFault(404, 'CHECK_RUN_NOT_FOUND');
    }
    if (entry.sseResponses.size >= 8) {
      throw new ApiFault(429, 'TOO_MANY_STREAMS');
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    let listener: ((ev: CheckTerminalEvent) => void) | undefined;
    const cleanup = () => {
      if (listener) entry.subscribers.delete(listener);
      entry.sseResponses.delete(res);
    };
    const sendFrame = (ev: CheckTerminalEvent) => {
      if (res.writableEnded || res.destroyed) {
        cleanup();
        return;
      }
      if (res.writableLength > 256 * 1024) {
        cleanup();
        res.destroy();
        return;
      }
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    };

    const snap = this.materializeSnapshot(entry);
    sendFrame({ type: 'snapshot', snapshot: snap });
    if (snap.status !== 'running') {
      sendFrame({ type: 'done', snapshot: snap });
      if (!res.writableEnded && !res.destroyed) res.end();
      return;
    }

    entry.sseResponses.add(res);
    listener = (ev: CheckTerminalEvent) => sendFrame(ev);
    entry.subscribers.add(listener);
    req.once('close', cleanup);
    res.once('close', cleanup);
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
    const entries = [...this.runsById.values()];
    const active = entries.filter((e) => e.handle);
    await Promise.allSettled(active.map((e) => e.handle!.cancel()));
    for (const entry of entries) {
      for (const r of [...entry.sseResponses]) {
        if (!r.writableEnded) r.end();
      }
      entry.sseResponses.clear();
      entry.subscribers.clear();
    }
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
    if (parts.length === 6 && parts[5] === 'terminal' && method === 'POST') {
      const body = await parseBody(req, startTerminalCommandInput);
      return { status: 201, data: await this.startTerminal(wsId, body) };
    }
    if (parts.length === 7 && parts[5] === 'runs' && method === 'GET') {
      const rid = z.uuid().safeParse(parts[6]);
      if (!rid.success) throw new ApiFault(400, 'INVALID_REQUEST');
      return { status: 200, data: this.getRun(wsId, rid.data) };
    }
    if (parts.length === 8 && parts[5] === 'runs' && parts[7] === 'stdin' && method === 'POST') {
      const rid = z.uuid().safeParse(parts[6]);
      if (!rid.success) throw new ApiFault(400, 'INVALID_REQUEST');
      const body = await parseBody(req, writeCheckStdinInput);
      return { status: 200, data: this.writeStdin(wsId, rid.data, body) };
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
