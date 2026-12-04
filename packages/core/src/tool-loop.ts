import type {
  ChatMessage,
  ChatMessagePart,
  RunRecord,
  CreateTurnRequest,
  RelayStreamEvent,
  ToolExecutionOutput,
  ModelFinishReason,
  ApprovalRequest,
} from '@hlhaya-porta/contracts';
import {
  applyChangesetAtomically,
  type CapabilityBus,
  type Proposal,
} from '@hlhaya-porta/capability-bus';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { Store, ApiFault } from './store.js';
export async function persist<T>(write: () => T): Promise<T> {
  for (;;) {
    try {
      return write();
    } catch (e) {
      if ((e as { errcode?: number }).errcode !== 5) throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
type Tool = Extract<RelayStreamEvent, { type: 'tool_call' }>;
type EventSink = (r: RunRecord, e: RelayStreamEvent) => Promise<void>;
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
    return this.waitForApproval(a,signal,notify);
  }
  async waitForApproval(a:ApprovalRequest,signal:AbortSignal,notify:(approval:ApprovalRequest)=>Promise<void>){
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
    const result = await bus.execute(
      tool.toolName,
      JSON.parse(tool.argsJson),
      r.assistantMessageId,
      loaded,
      signal,
    );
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
        output = { summary: '已应用文件提案', content: proposal.file, anchors: [proposal.file] };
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
    const available = this.busFor(r.sessionId),
      loaded = new Set<string>();
    for (let step = 1; step <= 8; step++) {
      signal.throwIfAborted();
      if (step > 1) await announce(r, step);
      const calls: Tool[] = [];
      let finishReason: ModelFinishReason | undefined,
        failed = false;
      const requestId = step === 1 ? r.runId : r.runId + '/' + step;
      const rawMessages = this.store.workbench.modelMessages(r.sessionId);
      const modelMessages = this.hydrateMessages ? await this.hydrateMessages(rawMessages) : rawMessages;
      await this.gateway.invoke(
        {
          requestId,
          sessionId: r.sessionId,
          runId: r.runId,
          model: r.model,
          messages: modelMessages,
          staticSystemPrefix: await this.memoryPrefix?.(r.sessionId),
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
      if (finishReason !== 'tool_calls' || !available || step === 8 || calls.length > 32) {
        const code =
          step === 8 ? 'STEP_LIMIT' : !available ? 'WORKSPACE_NOT_AUTHORIZED' : 'INVALID_TOOL_BATCH';
        await sink(r, { type: 'error', code, message: code, retryable: false, afterOutputStarted: true });
        return;
      }
      const results: ChatMessagePart[] = [];
      for (const tool of calls) {
        signal.throwIfAborted();
        let output: ToolExecutionOutput;
        try {
          output = await this.execute(available, r, tool, loaded, signal, (a) => approval(r, a));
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
          output = {
            isError: true,
            summary: '工具调用失败',
            content:
              typeof (e as { code?: unknown }).code === 'string'
                ? String((e as { code: string }).code)
                : 'INVALID_TOOL_INPUT',
            nextActionHint: '检查权限、路径和参数。',
          };
        }
        signal.throwIfAborted();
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
