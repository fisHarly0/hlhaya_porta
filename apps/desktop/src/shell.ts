import { app, BrowserWindow, ipcMain, Menu, Tray, type IpcMainInvokeEvent } from 'electron';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { startHost } from './host.js';
const page = fileURLToPath(new URL('./shell.html', import.meta.url));
export async function startShell(dataDir: string, configFile?: string, visible = true) {
  const host = await startHost(dataDir, configFile);
  let window: BrowserWindow | undefined,
    tray: Tray | undefined,
    closing = false;
  const installed: string[] = [];
  function handle(topic: string, fn: (...args: unknown[]) => unknown) {
    ipcMain.handle(topic, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (
        !window ||
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame ||
        event.senderFrame?.url !== pathToFileURL(page).href
      )
        throw new Error('Untrusted renderer');
      return fn(...args);
    });
    installed.push(topic);
  }
  function reveal() {
    if (window && !window.isDestroyed()) {
      window.show();
      window.focus();
    }
  }
  async function close() {
    closing = true;
    for (const topic of installed.splice(0)) ipcMain.removeHandler(topic);
    tray?.destroy();
    if (window && !window.isDestroyed()) window.destroy();
    await host.close();
  }
  try {
    window = new BrowserWindow({
      title: 'hlhaya porta',
      width: 680,
      height: 460,
      show: false,
      webPreferences: {
        preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        devTools: false,
      },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (e) => e.preventDefault());
    window.webContents.on('will-attach-webview', (e) => e.preventDefault());
    window.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    window.webContents.session.setPermissionCheckHandler(() => false);
    handle('porta:status', async () => ({ health: await host.api('/health'), refs: host.refs }));
    handle('porta:save', (r, s) =>
      host.save(z.string().max(256).parse(r), z.string().min(1).max(16384).parse(s)),
    );
    handle('porta:create', (title) =>
      host.api('/api/sessions', { title: z.string().trim().min(1).max(300).parse(title) }),
    );
    handle('porta:turn', (id, text, key) =>
      host.api('/api/sessions/' + z.uuid().parse(id) + '/turns', {
        text: z.string().min(1).max(256000).parse(text),
        clientTurnId: z.uuid().parse(key),
      }),
    );
    handle('porta:run', (id) => host.api('/api/runs/' + z.uuid().parse(id)));
    handle('porta:cancel', (id) => host.api('/api/runs/' + z.uuid().parse(id) + '/cancel', {}));
    await window.loadFile(page);
    tray = new Tray(await app.getFileIcon(process.execPath, { size: 'small' }));
    tray.setToolTip('hlhaya porta');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开', click: reveal },
        { label: '退出', click: () => app.quit() },
      ]),
    );
    tray.on('click', reveal);
    window.on('close', (event) => {
      if (!closing) {
        event.preventDefault();
        window?.hide();
      }
    });
    if (visible) reveal();
    return { window, close, reveal };
  } catch (e) {
    await close();
    throw e;
  }
}
