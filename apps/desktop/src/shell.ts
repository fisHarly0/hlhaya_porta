import { app, BrowserWindow, Menu, Tray } from 'electron';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installBridge } from './bridge.js';
import { startHost } from './host.js';
const page = fileURLToPath(new URL('../../web/dist/index.html', import.meta.url));
export async function startShell(dataDir: string, configFile?: string, visible = true) {
  const host = await startHost(dataDir, configFile);
  let window: BrowserWindow | undefined,
    tray: Tray | undefined,
    closing = false;
  let unbind: (() => void) | undefined;
  function reveal() {
    if (window && !window.isDestroyed()) {
      window.show();
      window.focus();
    }
  }
  async function close() {
    closing = true;
    unbind?.();
    tray?.destroy();
    if (window && !window.isDestroyed()) window.destroy();
    await host.close();
  }
  try {
    window = new BrowserWindow({
      title: 'hlhaya porta',
      width: 1280,
      height: 820,
      minWidth: 920,
      minHeight: 620,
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
    window.webContents.session.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (_details, done) => done({ cancel: true }),
    );
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (e) => e.preventDefault());
    window.webContents.on('will-attach-webview', (e) => e.preventDefault());
    window.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    window.webContents.session.setPermissionCheckHandler(() => false);
    unbind = installBridge(window.webContents, pathToFileURL(page).href, host);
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
