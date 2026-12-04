import { z } from 'zod';
import { saveRemoteBridgeConfigInput } from '@hlhaya-porta/core';
import type { startHost } from './host.js';

type Bind = <T extends unknown[]>(
  name: string,
  args: z.ZodType<T>,
  action: (...values: NoInfer<T>) => unknown,
) => void;

export interface SupershellControls {
  openQuickAsk(): void;
  expandQuickAskSession(sessionId: string): void;
}

export function installRemoteBridge(
  bind: Bind,
  host: Awaited<ReturnType<typeof startHost>>,
  controls: SupershellControls,
) {
  bind('remoteBridgeState', z.tuple([]), () => host.api('/api/remote-bridge/state'));
  bind('remoteBridgeSaveConfig', z.tuple([saveRemoteBridgeConfigInput]), (payload) =>
    host.api('/api/remote-bridge/config', payload),
  );
  bind('remoteBridgeSaveToken', z.tuple([z.string().trim().min(1).max(4096)]), async (botToken) => {
    await host.saveRemoteBridgeToken(botToken);
    return { saved: true as const };
  });
  bind('remoteBridgeCreatePairCode', z.tuple([]), () =>
    host.api('/api/remote-bridge/pair-code', {}),
  );
  bind('remoteBridgeUnpair', z.tuple([]), () => host.api('/api/remote-bridge/unpair', {}));
  bind('remoteBridgePollOnce', z.tuple([]), () => host.api('/api/remote-bridge/poll-once', {}));
  bind('openQuickAsk', z.tuple([]), () => {
    controls.openQuickAsk();
  });
  bind('expandQuickAskSession', z.tuple([z.uuid()]), (sessionId) => {
    controls.expandQuickAskSession(sessionId);
  });
}
