import {
  applyDepthInjections,
  redactSecrets,
  type ApprovalRequest,
  type ChatMessage,
  type ChatMessagePart,
  type CreateTurnRequest,
  type ModelFinishReason,
  type RelayStreamEvent,
  type RunRecord,
  type ToolExecutionOutput,
} from '@hlhaya-porta/contracts';
import {
  CapabilityFault,
  applyChangesetAtomically,
  type CapabilityBus,
  type Proposal,
} from '@hlhaya-porta/capability-bus';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { Store, ApiFault } from './store.js';

export async function persist<T>(write: () => T): Promise<T> {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      return write();
    } catch (e) {
      if ((e as { errcode?: number }).errcode !== 5 || attempt === 59) throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('SQLITE_BUSY_TIMEOUT');
}

type Tool = Extract<RelayStreamEvent, { type: 'tool_call' }>;
type EventSink = (r: RunRecord, e: RelayStreamEvent) => Promise<void>;

const READ_ONLY_CONCURRENCY = 6;
const DEFAULT_MAX_STEPS = 32;
const MIN_MAX_STEPS = 1;
const MAX_MAX_STEPS = 40;

function defaultHintForCode(code: string): string {
  switch (code) {
    case 'TARGET_NOT_FOUND':
      return '请先调用 read_file 读取最新原文与 sha256，确认缩进与行内容完全一致后再重试。';
    case 'AMBIGUOUS_TARGET':
      return '请补充更多前后文确保唯一命中，或显式设置 replaceAll: true。';
    case 'OVERLAPPING_EDITS':
      return '请将重叠或相邻的编辑合并为单条替换项。';
    case 'PREIMAGE_CONFLICT':
      return '文件已被修改或新建，请先用 read_file 取得最新 sha256 后重提提案。';
    case 'FILE_NOT_FOUND':
    case 'ENOENT':
      return '路径不存在，请先调用 find_files 或 list_directory 确认准确路径。';
    case 'UNSAFE_REGEX':
      return '请改用字面量搜索（isRegex: false）或移除嵌套量词与环视语法。';
    case 'SAFE_MODE':
      return '当前处于 Safe Mode，禁用读技能与临时命令，请改用安全只读工具或预设检查。';
    case 'TOOL_NOT_LOADED':
      return '该工具为延迟加载，请先调用 search_capabilities 搜索并加载后再调用。';
    default:
      return '请根据上述具体报错修正路径、sha256 或参数后重试。';
  }
}

function formatToolError(e: unknown): ToolExecutionOutput {
  if (e instanceof CapabilityFault) {
    const rawDetail = e.detail ? `${e.code}: ${e.detail}` : e.code;
    return {
      isError: true,
      summary: `工具失败 (${e.code})`,
      content: redactSecrets(rawDetail).text.slice(0, 2000),
      nextActionHint: e.hint ?? defaultHintForCode(e.code),
    };
  }
  if (e instanceof SyntaxError) {
    return {
      isError: true,
      summary: '工具参数 JSON 解析失败',
      content: redactSecrets(e.message).text.slice(0, 500),
      nextActionHint: '请确认工具调用 arguments 为合法严格 JSON 对象。',
    };
  }
  const maybeZod = e as { issues?: Array<{ path?: Array<string | number>; message?: string }> };
  if (Array.isArray(maybeZod?.issues) && maybeZod.issues.length > 0) {
    const formatted = maybeZod.issues
      .slice(0, 6)
      .map((iss) => `${iss.path?.length ? iss.path.join('.') : 'root'}: ${iss.message ?? 'invalid'}`)
      .join('; ');
    return {
      isError: true,
      summary: '工具参数 Schema 校验失败',
      content: redactSecrets(formatted).text,
      nextActionHint: '对照工具参数 schema 修正字段名或取值类型后重试。',
    };
  }
  const code = typeof (e as { code?: unknown })?.code === 'string' ? (e as { code: string }).code : '';
  const msg = e instanceof Error ? e.message : String(e);
  return {
    isError: true,
    summary: code ? `工具失败 (${code})` : '工具调用失败',
    content: redactSecrets(code || msg || 'INVALID_TOOL_INPUT').text.slice(0, 500),
    nextActionHint: defaultHintForCode(code),
  };
}

async function runWithConcurrencyLimit<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]!, idx);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => runWorker()),
  );
  return results;
}

export class ToolLoop {
  private waiters = new Map<string, (approved: boolean) => void>();
  constructor(
    private store: Store,
    private gateway: RelayGateway,
    private busFor: (id: string) => CapabilityBus | undefined,
    private memoryPrefix?: (id: string) => Promise<string | undefined>,
    private hydrateMessages?: (messages: ChatMessage[]) => Promise<ChatMessage[]>,
  ) {}
  decision(id: string, approve: boolean) {
    const result = this.store.workflow.decide(id, approve);
    if (result.changed) this.waiters.get(id)?.(approve);
    return result.approval;
  }
  private async permission(
    r: RunRecord,
    tool: Tool,
    p: Proposal,
    signal: AbortSignal,
    notify: (approval: ApprovalRequest) => Promise<void>,
  ) {
    signal.throwIfAborted();
    const a = await persist(() => this.store.workflow.propose(r, tool.toolCallId, p));
    return this.waitForApproval(a, signal, notify);
  }
  async waitForApproval(
    a: ApprovalRequest,
    signal: AbortSignal,
    notify: (approval: ApprovalRequest) => Promise<void>,
  ) {
    let wake!: (approved: boolean) => void;
    const answer = new Promise<boolean>((done) => {
      wake = done;
    });
    const abort = () => wake(false);
    this.waiters.set(a.id, wake);
    signal.addEventListener('abort', abort, { once: true });
    try {
      signal.throwIfAborted();
      await notify(a);
      const approved = await answer;
      signal.throwIfAborted();
      if (!approved) throw new ApiFault(409, 'APPROVAL_REJECTED');
      return a.id;
    } finally {
      signal.removeEventListener('abort', abort);
      this.waiters.delete(a.id);
    }
  }
  private async execute(
    bus: CapabilityBus,
    r: RunRecord,
    tool: Tool,
    loaded: Set<string>,
    signal: AbortSignal,
    notify: (a: ApprovalRequest) => Promise<void>,
  ) {
    const parsedArgs: unknown = JSON.parse(tool.argsJson);
    const result = await bus.execute(tool.toolName, parsedArgs, r.assistantMessageId, loaded, signal);
    if ('output' in result) {
      for (const n of result.loaded ?? []) loaded.add(n);
      return result.output;
    }
    const id = await this.permission(r, tool, result.proposal, signal, notify);
    try {
      const proposal = result.proposal;
      let output: ToolExecutionOutput;
      if (proposal.kind === 'file-diff') {
        await this.store.files.mutate(
          bus,
          proposal.file.replaceAll('\\', '/'),
          id,
          {
            actor: 'agent-proposal',
            approvalId: id,
            messageId: r.assistantMessageId,
            runId: r.runId,
            sessionId: r.sessionId,
          },
          [proposal.snapshot, proposal.replacement],
          (hooks) => bus.apply(proposal, signal, hooks),
        );
        output = {
          summary: proposal.replacement === null ? '已删除文件提案' : '已应用文件提案',
          content: proposal.file,
          anchors: [proposal.file],
        };
      } else if (proposal.kind === 'changeset') {
        const appliedPaths = await applyChangesetAtomically(
          bus.workspace,
          proposal,
          signal,
          async (idx, fp, write) => {
            await this.store.files.mutate(
              bus,
              fp.file.replaceAll('\\', '/'),
              `${id}:${idx}`,
              {
                actor: 'agent-proposal',
                approvalId: id,
                messageId: r.assistantMessageId,
                runId: r.runId,
                sessionId: r.sessionId,
              },
              [fp.snapshot, fp.replacement],
              write,
            );
          },
          (idx) => persist(() => this.store.files.markRolledBack(bus, `${id}:${idx}`)),
        );
        output = {
          summary: `已原子应用 ${appliedPaths.length} 个文件变更`,
          content: appliedPaths.join('\n'),
          anchors: appliedPaths,
        };
      } else {
        output = await bus.apply(proposal, signal);
      }
      await persist(() => this.store.workflow.settle(id, 'applied'));
      return output;
    } catch (e) {
      await persist(() => this.store.workflow.settle(id, 'failed'));
      throw e;
    }
  }
  async run(
    initial: RunRecord,
    input: CreateTurnRequest,
    signal: AbortSignal,
    sink: EventSink,
    announce: (r: RunRecord, step: number) => Promise<void>,
    approval: (r: RunRecord, a: ApprovalRequest) => Promise<void>,
    activity: (
      r: RunRecord,
      t: Tool,
      status: 'completed' | 'failed',
      output: ToolExecutionOutput,
    ) => Promise<void>,
  ) {
    let r = initial;
    const available = this.busFor(r.sessionId);
    const loaded = new Set<string>();
    const maxSteps = Math.max(
      MIN_MAX_STEPS,
      Math.min(MAX_MAX_STEPS, Math.trunc(input.maxSteps ?? DEFAULT_MAX_STEPS)),
    );
    let lastErrKey = '';
    let sameErrCount = 0;

    for (let step = 1; step <= maxSteps; step++) {
      signal.throwIfAborted();
      if (step > 1) await announce(r, step);
      const calls: Tool[] = [];
      let finishReason: ModelFinishReason | undefined,
        failed = false;
      const requestId = step === 1 ? r.runId : r.runId + '/' + step;
      const rawMessages = this.store.workbench.modelMessages(r.sessionId);
      const hydratedMessages = this.hydrateMessages ? await this.hydrateMessages(rawMessages) : rawMessages;
      const modelMessages = applyDepthInjections(
        hydratedMessages,
        input.promptContext?.depthInjections,
        input.promptContext?.assistantPrefill,
      );
      const basePrefix = await this.memoryPrefix?.(r.sessionId);
      const staticSystemPrefix =
        [basePrefix, input.promptContext?.systemPrefix].filter(Boolean).join('\n\n') || undefined;
      await this.gateway.invoke(
        {
          requestId,
          sessionId: r.sessionId,
          runId: r.runId,
          model: r.model,
          messages: modelMessages,
          staticSystemPrefix,
          temperature: input.promptContext?.temperature,
          preferredChannelId: input.preferredChannelId,
          enableReasoning: input.enableReasoning,
          tools: available?.tools(loaded),
        },
        {
          signal,
          onDispatch: (l) => persist(() => this.store.log(l)),
          onAttempt: (l) => persist(() => this.store.log(l)),
          onEvent: async (e) => {
            if (e.type === 'output_started') {
              await persist(() => this.store.markOutput(requestId, e.attempt, e.ttftMs));
              return;
            }
            if (e.type === 'completed') {
              finishReason = e.finishReason;
              if (!calls.length) await sink(r, e);
              return;
            }
            if (e.type === 'tool_call') calls.push(e);
            if (e.type === 'error') failed = true;
            await sink(r, e);
          },
        },
      );
      if (!calls.length || failed) return;
      if (finishReason !== 'tool_calls' || !available || step === maxSteps || calls.length > 32) {
        const code =
          step === maxSteps ? 'STEP_LIMIT' : !available ? 'WORKSPACE_NOT_AUTHORIZED' : 'INVALID_TOOL_BATCH';
        await sink(r, { type: 'error', code, message: code, retryable: false, afterOutputStarted: true });
        return;
      }

      const executeSafe = async (tool: Tool): Promise<ToolExecutionOutput> => {
        try {
          return await this.execute(available, r, tool, loaded, signal, (a) => approval(r, a));
        } catch (e) {
          signal.throwIfAborted();
          if (e instanceof ApiFault && e.code === 'APPROVAL_REJECTED') {
            throw e;
          }
          return formatToolError(e);
        }
      };

      const outputs = new Array<ToolExecutionOutput>(calls.length);
      let cursor = 0;
      try {
        while (cursor < calls.length) {
          signal.throwIfAborted();
          const tool = calls[cursor]!;
          const isConcurrentSafe =
            !tool.toolName.startsWith('mcp_') && available.isReadOnlyTool(tool.toolName);
          if (!isConcurrentSafe) {
            outputs[cursor] = await executeSafe(tool);
            cursor += 1;
            continue;
          }
          const runStart = cursor;
          while (
            cursor < calls.length &&
            !calls[cursor]!.toolName.startsWith('mcp_') &&
            available.isReadOnlyTool(calls[cursor]!.toolName)
          ) {
            cursor += 1;
          }
          const slice = calls.slice(runStart, cursor);
          const batchOutputs = await runWithConcurrencyLimit(
            slice,
            READ_ONLY_CONCURRENCY,
            (item) => executeSafe(item),
          );
          for (let k = 0; k < batchOutputs.length; k++) {
            outputs[runStart + k] = batchOutputs[k]!;
          }
        }
      } catch (e) {
        signal.throwIfAborted();
        if (e instanceof ApiFault && e.code === 'APPROVAL_REJECTED') {
          await sink(r, {
            type: 'error',
            code: e.code,
            message: e.code,
            retryable: false,
            afterOutputStarted: true,
          });
          return;
        }
        throw e;
      }

      const results: ChatMessagePart[] = [];
      for (let i = 0; i < calls.length; i++) {
        signal.throwIfAborted();
        const tool = calls[i]!;
        let output = outputs[i]!;
        if (output.isError) {
          const errKey = `${tool.toolName}\0${tool.argsJson}\0${output.summary}`;
          if (errKey === lastErrKey) sameErrCount += 1;
          else {
            lastErrKey = errKey;
            sameErrCount = 1;
          }
          if (sameErrCount >= 5) {
            await activity(r, tool, 'failed', output);
            await sink(r, {
              type: 'error',
              code: 'TOOL_LOOP_STALLED',
              message: '连续 5 次重复相同失败工具调用，已自动中止防死循环。',
              retryable: false,
              afterOutputStarted: true,
            });
            return;
          }
          if (sameErrCount >= 3) {
            output = {
              ...output,
              nextActionHint: `${output.nextActionHint ?? ''} [防死循环提示：同一调用已连续失败 ${sameErrCount} 次，第 5 次将自动中止；请立即更换搜索策略、核对文件原文或向用户说明阻塞]`.trim(),
            };
          }
        } else {
          lastErrKey = '';
          sameErrCount = 0;
        }

        await activity(r, tool, output.isError ? 'failed' : 'completed', output);
        results.push({
          type: 'tool_result',
          toolName: tool.toolName,
          toolCallId: tool.toolCallId,
          toolResult: output,
          isError: output.isError,
        });
      }
      signal.throwIfAborted();
      r = await persist(() => this.store.workflow.nextStep(r, results));
    }
  }
}
