import { app, Menu, Tray } from 'electron';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const labels = { idle: '空闲', running: '运行中', approval: '待审批', uncertain: '回执待核对' } as const;
const activity = z.object({ state: z.enum(['idle', 'running', 'approval', 'uncertain']) });
const boardProfiles = z.object({ profiles: z.array(z.string()).optional() });
type State = keyof typeof labels;
const image = (state: State) => fileURLToPath(new URL('./brand/tray-' + state + '.png', import.meta.url));

export interface TrayExtras {
  readProfiles?: () => Promise<unknown>;
  switchProfile?: (name: string) => Promise<void>;
  unrestAll?: () => Promise<unknown>;
  openQuickAsk?: () => void;
}

export function installTray(
  read: () => Promise<unknown>,
  reveal: () => void,
  extras?: TrayExtras,
) {
  const tray = new Tray(image('idle'));
  let current: State | undefined;
  let profileSignature = '';
  let closing = false;
  let timer: NodeJS.Timeout;

  function show(state: State, profiles: string[]) {
    const nextSig = profiles.join('\0');
    if (current === state && profileSignature === nextSig) return;
    current = state;
    profileSignature = nextSig;
    tray.setImage(image(state));
    tray.setToolTip('hlhaya porta · ' + labels[state]);
    const profileSubmenu =
      profiles.length > 0
        ? profiles.map((name) => ({
            label: name,
            click: () => {
              void extras?.switchProfile?.(name).catch(() => {});
            },
          }))
        : [{ label: '暂无已存 Profile', enabled: false }];

    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: labels[state], enabled: false },
        { label: '打开', click: reveal },
        { label: '打开速问小窗', click: () => extras?.openQuickAsk?.() },
        { label: '切换 CLI Profile', submenu: profileSubmenu },
        {
          label: '解除全部上游冷却',
          click: () => {
            void extras?.unrestAll?.().catch(() => {});
          },
        },
        { label: '退出', click: () => app.quit() },
      ]),
    );
  }

  async function refresh() {
    let nextState: State = current ?? 'idle';
    let nextProfiles = profileSignature ? profileSignature.split('\0') : [];
    try {
      const result = activity.parse(await read());
      nextState = result.state;
    } catch {
      /* 暂时读不到时保留最后已知状态。 */
    }
    if (extras?.readProfiles) {
      try {
        const parsed = boardProfiles.safeParse(await extras.readProfiles());
        if (parsed.success && parsed.data.profiles) nextProfiles = parsed.data.profiles;
      } catch {
        /* 忽略路由板未启用或瞬时读取异常 */
      }
    }
    if (!closing) show(nextState, nextProfiles);
    if (!closing) timer = setTimeout(refresh, 1200);
  }

  show('idle', []);
  tray.on('click', reveal);
  void refresh();
  return () => {
    closing = true;
    clearTimeout(timer);
    tray.destroy();
  };
}
