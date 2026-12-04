import type {
  CreatePipelineInput,
  EvalRunReport,
  PipelineRunRecord,
  PortaDesktopBridge,
  RunEvalInput,
} from '@hlhaya-porta/contracts';
import { requestEnvelope, requireBridge, type DaemonConnectionConfig } from './daemon-client';

export function pipelineClient(cfg: DaemonConnectionConfig) {
  function rpc<T>(bridge: (b: PortaDesktopBridge) => Promise<T>, url: string, body?: unknown): Promise<T> {
    if (cfg.mode === 'desktop') return bridge(requireBridge());
    if (cfg.mode !== 'live') throw new Error('请连接本机 Core');
    return requestEnvelope(
      cfg,
      url,
      body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) },
    );
  }

  return {
    list: (sessionId: string): Promise<PipelineRunRecord[]> =>
      rpc(
        (b) => b.pipelineList(sessionId),
        `/api/sessions/${encodeURIComponent(sessionId)}/pipelines`,
      ),
    get: (id: string): Promise<PipelineRunRecord> =>
      rpc((b) => b.pipelineGet(id), `/api/pipelines/${encodeURIComponent(id)}`),
    start: (input: CreatePipelineInput): Promise<PipelineRunRecord> =>
      rpc((b) => b.pipelineStart(input), '/api/pipelines', input),
    cancel: (id: string): Promise<PipelineRunRecord> =>
      rpc((b) => b.pipelineCancel(id), `/api/pipelines/${encodeURIComponent(id)}/cancel`, {}),
    evalList: (): Promise<EvalRunReport[]> =>
      rpc((b) => b.evalList(), '/api/eval/runs'),
    evalRun: (input: RunEvalInput): Promise<EvalRunReport> =>
      rpc((b) => b.evalRun(input), '/api/eval/run', input),
  };
}
