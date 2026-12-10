import { z } from 'zod';
import {
  importKnowledgeUrlInput,
  queryKnowledgeInput,
  saveKnowledgeConfigInput,
} from '@hlhaya-porta/core';
import type { startHost } from './host.js';

type Bind = <T extends unknown[]>(
  name: string,
  args: z.ZodType<T>,
  action: (...values: NoInfer<T>) => unknown,
) => void;

const id = z.uuid();

export function installKnowledgeBridge(
  bind: Bind,
  host: Awaited<ReturnType<typeof startHost>>,
) {
  bind('knowledgeState', z.tuple([id]), (sessionId) =>
    host.api('/api/knowledge/state?sessionId=' + sessionId),
  );
  bind('knowledgeSaveConfig', z.tuple([saveKnowledgeConfigInput]), (payload) =>
    host.api('/api/knowledge/config', payload),
  );
  bind('knowledgeSync', z.tuple([id]), (sessionId) =>
    host.api('/api/knowledge/sync', { sessionId }),
  );
  bind('knowledgeQuery', z.tuple([queryKnowledgeInput]), (payload) =>
    host.api('/api/knowledge/query', payload),
  );
  bind('knowledgeImportUrl', z.tuple([importKnowledgeUrlInput]), (payload) =>
    host.api('/api/knowledge/import-url', payload),
  );
}
