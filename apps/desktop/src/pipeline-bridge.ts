import { z } from 'zod';
import { createPipelineInput, runEvalInput } from '@hlhaya-porta/core';
import type { startHost } from './host.js';

type Bind = <T extends unknown[]>(
  name: string,
  args: z.ZodType<T>,
  action: (...values: NoInfer<T>) => unknown,
) => void;

const id = z.uuid();

export function installPipelineBridge(
  bind: Bind,
  host: Awaited<ReturnType<typeof startHost>>,
) {
  bind('pipelineList', z.tuple([id]), (sessionId) =>
    host.api('/api/sessions/' + sessionId + '/pipelines'),
  );
  bind('pipelineGet', z.tuple([id]), (pipelineId) =>
    host.api('/api/pipelines/' + pipelineId),
  );
  bind('pipelineStart', z.tuple([createPipelineInput]), (payload) =>
    host.api('/api/pipelines', payload),
  );
  bind('pipelineCancel', z.tuple([id]), (pipelineId) =>
    host.api('/api/pipelines/' + pipelineId + '/cancel', {}),
  );
  bind('evalList', z.tuple([]), () => host.api('/api/eval/runs'));
  bind('evalRun', z.tuple([runEvalInput]), (payload) =>
    host.api('/api/eval/run', payload),
  );
}
