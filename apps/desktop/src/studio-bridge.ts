import { z } from 'zod';
import {
  storyboardExportInput,
  storyboardSaveInput,
  studioActionInput,
  studioImportInput,
  studioInput,
  studioMaskUploadInput,
} from '@hlhaya-porta/core';
import type { startHost } from './host.js';

type Bind = <T extends unknown[]>(
  name: string,
  args: z.ZodType<T>,
  action: (...values: NoInfer<T>) => unknown,
) => void;

const id = z.uuid();
const media = '/api/media/';
const mediaQuery = z.strictObject({ sessionId: id, kind: z.enum(['image', 'video']).optional() });

export function installStudioBridge(
  bind: Bind,
  host: Awaited<ReturnType<typeof startHost>>,
) {
  bind('studioCatalog', z.tuple([]), () => host.api(media + 'catalog'));
  bind('studioPreview', z.tuple([studioInput]), (payload) => host.api(media + 'preview', payload));
  bind(
    'studioSubmit',
    z.tuple([
      studioInput,
      z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    ]),
    (request, confirmation?: string) => host.api(media + 'jobs', { request, confirmation }),
  );
  bind('studioImport', z.tuple([studioImportInput]), (payload) => host.api(media + 'import', payload));
  for (const [rpc, name] of [
    ['studioAssets', 'assets'],
    ['studioJobs', 'jobs'],
  ] as const) {
    bind(rpc, z.tuple([mediaQuery]), ({ sessionId, kind }) => {
      const q = new URLSearchParams({ sessionId });
      if (kind) q.set('kind', kind);
      return host.api(media + name + '?' + q);
    });
  }
  bind('studioJob', z.tuple([id, id]), (s, k) => host.api(media + 'jobs/' + k + '?sessionId=' + s));
  bind('studioAsset', z.tuple([id, id]), (s, k) => host.api(media + 'assets/' + k + '?sessionId=' + s));
  bind('studioBytes', z.tuple([id, id]), (s, k) => host.mediaBytes(s, k));
  bind('studioJobAction', z.tuple([id, id, studioActionInput]), (sessionId, k, action) =>
    host.api(media + 'jobs/' + k + '/actions', { sessionId, action }),
  );
  bind('studioUploadMask', z.tuple([studioMaskUploadInput]), (payload) =>
    host.api(media + 'masks', payload),
  );
  bind('studioStoryboard', z.tuple([id]), (sessionId) =>
    host.api(media + 'storyboards?sessionId=' + sessionId),
  );
  bind('studioSaveStoryboard', z.tuple([storyboardSaveInput]), (payload) =>
    host.api(media + 'storyboards', payload),
  );
  bind('studioExportStoryboard', z.tuple([storyboardExportInput]), (payload) =>
    host.api(media + 'storyboards/export', payload),
  );
}
