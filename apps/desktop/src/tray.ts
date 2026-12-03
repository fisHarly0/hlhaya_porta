import { app, Menu, Tray } from 'electron';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const labels = { idle: '空闲', running: '运行中', approval: '待审批', uncertain: '回执待核对' } as const;
const activity = z.object({ state: z.enum(['idle','running','approval','uncertain']) });
type State = keyof typeof labels;
const image = (state: State) => fileURLToPath(new URL('./brand/tray-' + state + '.png', import.meta.url));

export function installTray(read: () => Promise<unknown>, reveal: () => void) {
  const tray = new Tray(image('idle'));
  let current: State | undefined;
  let closing = false;
  let timer: NodeJS.Timeout;
  function show(state: State) {
    if (current === state) return;
    current = state;
    tray.setImage(image(state));
    tray.setToolTip('hlhaya porta · ' + labels[state]);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: labels[state], enabled: false },
      { label: '打开', click: reveal },
      { label: '退出', click: () => app.quit() },
    ]));
  }
  async function refresh() {
    try {
      const result = activity.parse(await read());
      if (!closing) show(result.state);
    } catch { /* 暂时读不到时保留最后已知状态。 */ }
    if (!closing) timer = setTimeout(refresh, 1200);
  }
  show('idle');
  tray.on('click', reveal);
  void refresh();
  return () => { closing = true; clearTimeout(timer); tray.destroy(); };
}
