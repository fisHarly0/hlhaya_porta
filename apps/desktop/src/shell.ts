import { BrowserWindow } from 'electron';
import { installTray } from './tray.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installBridge } from './bridge.js';
import { startHost } from './host.js';
const page = fileURLToPath(new URL('../../web/dist/index.html', import.meta.url));
export async function startShell(dataDir: string, configFile?: string, visible = true) {
  const host = await startHost(dataDir, configFile);
  let window: BrowserWindow | undefined,
    stopTray: (() => void) | undefined,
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
    stopTray?.();
    if (window && !window.isDestroyed()) window.destroy();
    await host.close();
  }
  try {
    window = new BrowserWindow({
      title: 'hlhaya porta',
      icon: fileURLToPath(new URL('./brand/porta.ico', import.meta.url)),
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
    stopTray = installTray(() => host.api('/api/activity'), reveal);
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
