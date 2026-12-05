import { BrowserWindow, type WebContents } from 'electron';
import { z } from 'zod';
import { installTray } from './tray.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installBridge } from './bridge.js';
import { startHost } from './host.js';

const page = fileURLToPath(new URL('../../web/dist/index.html', import.meta.url));
const iconPath = fileURLToPath(new URL('./brand/porta.ico', import.meta.url));
const preloadPath = fileURLToPath(new URL('./preload.cjs', import.meta.url));

function hardenWindow(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
}

export async function startShell(dataDir: string, configFile?: string, visible = true) {
  const host = await startHost(dataDir, configFile);
  let window: BrowserWindow | undefined,
    quickWindow: BrowserWindow | undefined,
    stopTray: (() => void) | undefined,
    closing = false;
  let unbind: (() => void) | undefined;
  const extraSenders = new Map<WebContents, string>();

  function reveal() {
    if (window && !window.isDestroyed()) {
      window.show();
      window.focus();
    }
  }

  function openQuickAsk() {
    if (closing) return;
    if (quickWindow && !quickWindow.isDestroyed()) {
      quickWindow.show();
      quickWindow.focus();
      return;
    }
    const qWin = new BrowserWindow({
      title: 'hlhaya porta · 速问',
      icon: iconPath,
      width: 560,
      height: 360,
      minWidth: 420,
      minHeight: 260,
      alwaysOnTop: true,
      show: false,
      webPreferences: {
        preload: preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        devTools: false,
      },
    });
    hardenWindow(qWin);
    const quickUrl = pathToFileURL(page).href + '?quick-ask=1';
    extraSenders.set(qWin.webContents, quickUrl);
    qWin.on('closed', () => {
      extraSenders.delete(qWin.webContents);
      if (quickWindow === qWin) quickWindow = undefined;
    });
    qWin.on('close', (ev) => {
      if (!closing) {
        ev.preventDefault();
        qWin.hide();
      }
    });
    quickWindow = qWin;
    void qWin.loadFile(page, { search: 'quick-ask=1' }).then(() => {
      if (!closing && !qWin.isDestroyed()) {
        qWin.show();
        qWin.focus();
      }
    });
  }

  function expandQuickAskSession(sessionId: string) {
    if (quickWindow && !quickWindow.isDestroyed()) quickWindow.hide();
    reveal();
    if (window && !window.isDestroyed()) {
      window.webContents.send('porta:activate-session', sessionId);
    }
  }

  async function close() {
    closing = true;
    unbind?.();
    stopTray?.();
    if (quickWindow && !quickWindow.isDestroyed()) quickWindow.destroy();
    if (window && !window.isDestroyed()) window.destroy();
    await host.close();
  }

  try {
    window = new BrowserWindow({
      title: 'hlhaya porta',
      icon: iconPath,
      width: 1280,
      height: 820,
      minWidth: 920,
      minHeight: 620,
      show: false,
      webPreferences: {
        preload: preloadPath,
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
    if (!window.webContents.session.protocol.isProtocolHandled('porta-sandbox')) {
      window.webContents.session.protocol.handle('porta-sandbox', (req) => {
        const doc = new URL(req.url).searchParams.get('doc') ?? '';
        return new Response(doc, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy':
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none';",
          },
        });
      });
    }
    hardenWindow(window);
    window.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    window.webContents.session.setPermissionCheckHandler(() => false);
    unbind = installBridge(window.webContents, pathToFileURL(page).href, host, extraSenders, {
      openQuickAsk,
      expandQuickAskSession,
    });
    await window.loadFile(page);
    stopTray = installTray(() => host.api('/api/activity'), reveal, {
      readProfiles: () => host.api('/api/switchboard/state'),
      switchProfile: async (name: string) => {
        const p = z
          .object({ previewId: z.uuid() })
          .parse(await host.api('/api/switchboard/preview-profile', { name }));
        await host.api('/api/switchboard/apply-cli', { previewId: p.previewId });
      },
      unrestAll: () => host.api('/api/switchboard/unrest-all', {}),
      openQuickAsk,
    });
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
