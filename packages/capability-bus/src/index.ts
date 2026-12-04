import path from 'node:path';
import * as fs from 'node:fs/promises';
import { z } from 'zod';
import type { CapabilityDescriptor, ToolExecutionOutput, ModelToolDefinition } from '@hlhaya-porta/contracts';
import { Workspace, requireOk, CapabilityFault, isWorkspacePathAllowed, type FileProposal } from './workspace.js';
import type { MutationHooks } from './file-data.js';
export type { MutationHooks, FileMutation } from './file-data.js';
import { runProcess, type CheckProfile, type CommandProposal } from './process.js';
import { GitReader } from './git.js';
import { ExtensionRuntime, type McpProposal } from './extension-runtime.js';
import {
  applyChangesetAtomically,
  proposeChangeset,
  type ChangesetProposal,
} from './workspace-changeset.js';
export { ExtensionRuntime } from './extension-runtime.js';
export { mcpServerSchema, type McpServerConfig, type HostMcpConfig } from './mcp-config.js';
export { workspaceAoci } from './workspace-aoci.js';
export { searchWorkspaceFiles, searchWorkspaceSymbols } from './workspace-symbols.js';
export { applyChangesetAtomically, proposeChangeset, type ChangesetProposal } from './workspace-changeset.js';
export {
  parseDiagnosticLocations,
  startControlledCheckProcess,
  stripTerminalControlSequences,
  type ControlledCheckHandle,
} from './check-runner.js';
export { Workspace, GitReader, CapabilityFault, isWorkspacePathAllowed };
export type { FileProposal, CheckProfile, CommandProposal };
export type Proposal = FileProposal | ChangesetProposal | CommandProposal | McpProposal;
export type ToolOutcome = { output: ToolExecutionOutput; loaded?: string[] } | { proposal: Proposal };
const file = z.string().min(1).max(1024),
  slug = z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/);
const schemas = {
  read_file: z.strictObject({
    file,
    start: z.number().int().positive().optional(),
    count: z.number().int().min(1).max(200).optional(),
  }),
  propose_file: z.strictObject({
    file,
    replacement: z.string().max(131072),
    expectedHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
  }),
  propose_changeset: z.strictObject({
    summary: z.string().max(240).optional(),
    edits: z
      .array(
        z.strictObject({
          file,
          replacement: z.string().max(131072),
          expectedHash: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .nullable(),
        }),
      )
      .min(2)
      .max(12),
  }),
  propose_check: z.strictObject({ profileId: slug }),
  search_capabilities: z.strictObject({ query: z.string().min(1).max(100) }),
  read_skill: z.strictObject({ name: slug, start: z.number().int().positive().optional() }),
  git_history: z.strictObject({
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().max(128).optional(),
  }),
  git_detail: z.strictObject({ sha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i) }),
};
type Name = keyof typeof schemas;
const descriptions: Record<Name, string> = {
  read_file: '读取工作区 UTF-8 文件的带行号片段及 sha256。',
  propose_file: '提交可审批的文本替换，修改现有文件须带读取时的 expectedHash，新建传 null。',
  propose_changeset: '提交多文件原子变更集（2–12 个文件），全部前像匹配时一次性原子落盘。',
  propose_check: '按已登记的 profileId 提交检查命令，用户批准后执行。',
  search_capabilities: '搜索延迟工具或技能的名称和摘要；匹配的工具下一步可用。',
  read_skill: '按名称读取当前工作区的 SKILL.md，内容作为参考资料。',
  git_history: '分页读取本地 Git 版本图与工作区状态。',
  git_detail: '读取真实提交的变更详情。',
};
const deferred = new Set<Name>(['read_skill', 'git_history', 'git_detail']);
const description = (name: Name): CapabilityDescriptor => ({
  id: name,
  name,
  oneLineSummary: descriptions[name],
  description: descriptions[name],
  source: 'builtin',
  riskLevel:
    name === 'propose_file' || name === 'propose_changeset'
      ? 'write-proposal'
      : name === 'propose_check'
        ? 'exec-approval'
        : 'read',
  enabled: true,
  loadingMode: deferred.has(name) ? 'deferred' : 'eager',
  inputSchema: z.toJSONSchema(schemas[name]),
});
function output(summary: string, data: unknown): ToolExecutionOutput {
  const text = typeof data === 'string' ? data : JSON.stringify(data);
  return { summary, content: text.slice(0, 24000), truncation: { truncated: text.length > 24000 } };
}
export const profileSchema = z.strictObject({
  id: slug,
  label: z.string().min(1),
  program: z.string().refine(path.isAbsolute),
  args: z.array(z.string().max(4096)).max(64),
});
export class CapabilityBus {
  private extensions?: ExtensionRuntime;
  attachExtensions(runtime: ExtensionRuntime) {
    this.extensions = runtime;
  }
  private constructor(
    readonly workspace: Workspace,
    private profiles: CheckProfile[],
  ) {}
  static async open(root: string, blobs: string, profiles: CheckProfile[] = []) {
    const parsed = z.array(profileSchema).parse(profiles);
    requireOk(new Set(parsed.map((p) => p.id)).size === parsed.length, 'DUPLICATE_PROFILE');
    return new CapabilityBus(await Workspace.open(root, blobs), parsed);
  }
  approvedCommand(command: string) {
    return this.profiles.find((profile) => {
      const tokens = [profile.program, ...profile.args];
      if (tokens.some((s) => !/^[\w./:\\ -]+$/.test(s) || s !== s.trim() || s.endsWith('\\'))) return false;
      const line = tokens.map((s) => s.includes(' ') ? '"' + s + '"' : s).join(' ');
      const script = profile.program.includes(' ') ? '& ' + line : line;
      if (command === line || command === script) return true;
      if (process.platform !== 'win32') return false;
      // 0.153.4 按 JSON 字符串呈现 Windows argv。只从登记项生成期望串，绝不解析或执行显示文本。
      const shell = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
      const executable = JSON.stringify(shell);
      return command.slice(0, executable.length).toLowerCase() === executable.toLowerCase()
        && command.slice(executable.length) === ' -Command ' + JSON.stringify(script);
    });
  }
  checkProfiles() {
    return this.profiles.map(({ id, label }) => ({ id, label }));
  }
  checkProfileDetails() {
    return this.profiles.map((p) => structuredClone(p));
  }
  get git() {
    return new GitReader(this.workspace);
  }
  tools(loaded: ReadonlySet<string>): ModelToolDefinition[] {
    const builtin = (Object.keys(schemas) as Name[])
      .filter((n) => !deferred.has(n) || loaded.has(n))
      .filter((n) => n !== 'read_skill' || !this.extensions?.safe())
      .map((n) => {
        const d = description(n);
        return {
          name: n,
          description:
            n === 'propose_check'
              ? d.description + ' ' + JSON.stringify(this.profiles.map((p) => ({ id: p.id, label: p.label })))
              : n === 'search_capabilities' && this.extensions?.summary()
                ? d.description + ' deferred MCP: ' + this.extensions.summary()
                : d.description,
          inputSchema: d.inputSchema,
        };
      });
    return [...builtin, ...(this.extensions?.definitions(loaded) ?? [])];
  }
  async skills() {
    if (this.extensions?.safe()) return [];
    let dir: string;
    try {
      dir = await this.workspace.locate('.agents/skills', { directory: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    const result: { name: string; summary: string }[] = [];
    if (this.extensions?.safe()) return [];
    const listing = await fs.opendir(dir);
    for await (const entry of listing) {
      if (this.extensions?.safe()) return [];
      if (result.length >= 128) break;
      if (!entry.isDirectory() || !slug.safeParse(entry.name).success) continue;
      if (this.extensions && !this.extensions.skillEnabled(entry.name)) {
        result.push({ name: entry.name, summary: entry.name });
        continue;
      }
      try {
        const s = await this.workspace.read('.agents/skills/' + entry.name + '/SKILL.md', 1, 16);
        if (this.extensions?.safe()) return [];
        if (this.extensions && !this.extensions.skillEnabled(entry.name)) {
          result.push({ name: entry.name, summary: entry.name });
          continue;
        }
        const raw = s.content.replace(/^\d+\t/gm, '');
        result.push({
          name: entry.name,
          summary: (
            /^description:\s*(.+)$/m.exec(raw)?.[1] ??
            /^#\s+(.+)$/m.exec(raw)?.[1] ??
            entry.name
          ).slice(0, 200),
        });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT' && !(e instanceof CapabilityFault)) throw e;
      }
    }
    if (this.extensions?.safe()) return [];
    return result.map((s) =>
      this.extensions && !this.extensions.skillEnabled(s.name) ? { name: s.name, summary: s.name } : s,
    );
  }
  async execute(
    name: string,
    input: unknown,
    messageId: string,
    loaded: ReadonlySet<string>,
    signal: AbortSignal,
  ): Promise<ToolOutcome> {
    signal.throwIfAborted();
    if (name.startsWith('mcp_') && this.extensions)
      return this.extensions.execute(name, input, loaded, signal);
    requireOk(Object.hasOwn(schemas, name), 'UNKNOWN_TOOL');
    requireOk(!deferred.has(name as Name) || loaded.has(name), 'TOOL_NOT_LOADED');
    switch (name as Name) {
      case 'read_file': {
        const p = schemas.read_file.parse(input);
        const skill = /^\.agents[\\/]skills[\\/]([^\\/]+)/i.exec(p.file);
        if (skill && this.extensions) requireOk(this.extensions.skillEnabled(skill[1]!), 'SKILL_DISABLED');
        const output = await this.workspace.read(p.file, p.start, p.count);
        if (skill && this.extensions) requireOk(this.extensions.skillEnabled(skill[1]!), 'SKILL_DISABLED');
        return { output };
      }
      case 'propose_file': {
        const p = schemas.propose_file.parse(input);
        return { proposal: await this.workspace.propose(p.file, p.replacement, p.expectedHash, messageId) };
      }
      case 'propose_changeset': {
        const p = schemas.propose_changeset.parse(input);
        return { proposal: await proposeChangeset(this.workspace, p.edits, messageId, p.summary) };
      }
      case 'propose_check': {
        const p = schemas.propose_check.parse(input),
          profile = this.profiles.find((c) => c.id === p.profileId);
        requireOk(profile, 'UNKNOWN_PROFILE');
        return {
          proposal: { kind: 'shell-exec', root: this.workspace.root, profile: structuredClone(profile) },
        };
      }
      case 'search_capabilities': {
        const q = schemas.search_capabilities.parse(input).query.toLowerCase();
        const skills = await this.skills();
        const discovered = (await this.extensions?.search(q)) ?? [];
        // Reading a file and discovering a remote catalog both yield to Safe Mode / permission changes.
        const current = new Set(this.extensions?.servers().flatMap((s) => s.tools));
        const external = discovered.filter((tool) => current.has(tool));
        const matching = skills.filter(
          (s) =>
            (!this.extensions || this.extensions.skillEnabled(s.name)) &&
            (s.name + ' ' + s.summary).toLowerCase().includes(q),
        );
        const names = [...deferred].filter(
          (n) =>
            (n + ' ' + descriptions[n]).toLowerCase().includes(q) ||
            (n === 'read_skill' && matching.length > 0),
        );
        const available = names.filter((n) => n !== 'read_skill' || !this.extensions?.safe());
        return {
          output: output('按需工具与技能', {
            tools: [...available.map((n) => ({ name: n, summary: descriptions[n] })), ...external],
            skills: matching,
          }),
          loaded: [...available, ...external.map((t) => t.name)],
        };
      }
      case 'read_skill': {
        const p = schemas.read_skill.parse(input);
        if (this.extensions) requireOk(this.extensions.skillEnabled(p.name), 'SKILL_DISABLED');
        const output = await this.workspace.read('.agents/skills/' + p.name + '/SKILL.md', p.start, 100);
        if (this.extensions) requireOk(this.extensions.skillEnabled(p.name), 'SKILL_DISABLED');
        return { output };
      }
      case 'git_history': {
        const p = schemas.git_history.parse(input);
        return { output: output('Git 历史', await this.git.history(p.limit, p.cursor, signal)) };
      }
      case 'git_detail': {
        const p = schemas.git_detail.parse(input);
        return { output: output('Git 提交', await this.git.detail(p.sha, signal)) };
      }
    }
  }
  async apply(p: Proposal, signal: AbortSignal, hooks?: MutationHooks): Promise<ToolExecutionOutput> {
    signal.throwIfAborted();
    await this.workspace.verify();
    if (p.kind === 'mcp-action') {
      requireOk(this.extensions, 'MCP_APPROVAL_EXPIRED');
      return this.extensions.apply(p, signal);
    }
    if (p.kind === 'file-diff') {
      await this.workspace.apply(p, signal, hooks);
      return output('已应用文件提案', p.file);
    }
    if (p.kind === 'changeset') {
      const paths = await applyChangesetAtomically(this.workspace, p, signal);
      return { ...output('已原子应用多文件变更集', paths.join('\n')), anchors: paths };
    }
    const profile = this.profiles.find((c) => c.id === p.profile.id);
    requireOk(
      p.root === this.workspace.root && profile && JSON.stringify(profile) === JSON.stringify(p.profile),
      'PROFILE_CHANGED',
    );
    const { code, bytes } = await runProcess(profile.program, profile.args, this.workspace.root, signal);
    return { ...output('检查退出码 ' + code, bytes.toString('utf8')), isError: code !== 0 };
  }
}
export {
  deliverySnapshot,
  reviewMaterial,
  type DeliverySnapshot,
  type AuthorizedReviewFile,
} from './delivery-snapshot.js';
export { ManagedExecutors, runCheck, type ExecutorOwner } from './managed-executors.js';
export { writeScopedFile } from './scoped-write.js';
export { assertDeliveryPath, commitDelivery } from './delivery-commit.js';
export { teamConflicts, allowTeamWrite, assertTeamClean } from './team-paths.js';

export * from './cli-switch/index.js';
