import { randomUUID } from 'node:crypto';
import { BrowserWindow, session } from 'electron';

export interface OffscreenHyperFramesInput {
  html: string;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
}

function withStepTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`OFFSCREEN_TIMEOUT:${label}`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export async function renderHtmlFramesOffscreen(
  req: OffscreenHyperFramesInput,
  onFramePng: (frameIndex: number, pngBytes: Buffer) => Promise<void>,
): Promise<{ blockedRequests: string[] }> {
  const width = Math.max(160, Math.min(1920, Math.floor((req.width || 640) / 2) * 2));
  const height = Math.max(120, Math.min(1080, Math.floor((req.height || 360) / 2) * 2));
  const fps = Math.max(1, Math.min(60, Math.round(req.fps || 30)));
  const totalFrames = Math.max(1, Math.min(900, Math.round(req.totalFrames || 1)));

  const partitionName = `hyperframes-isolated-${randomUUID()}`;
  const isolatedSession = session.fromPartition(partitionName, { cache: false });
  isolatedSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  isolatedSession.setPermissionCheckHandler(() => false);
  const blockedSet = new Set<string>();

  isolatedSession.webRequest.onBeforeRequest((details, callback) => {
    const u = details.url || '';
    if (u.startsWith('data:') || u === 'about:blank') {
      callback({ cancel: false });
      return;
    }
    if (blockedSet.size < 500) blockedSet.add(u.slice(0, 2048));
    callback({ cancel: true });
  });

  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    enableLargerThanScreen: true,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      session: isolatedSession,
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());

  try {
    win.webContents.setAudioMuted(true);
    win.webContents.setFrameRate(60);
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(req.html)}`;
    await withStepTimeout(win.loadURL(dataUrl), 8000, 'loadURL');

    for (let i = 0; i < totalFrames; i++) {
      const seekScript = `(async function(){
        var sec = ${i} / ${fps};
        if (typeof document.getAnimations === "function") {
          document.getAnimations().forEach(function(anim) {
            try { anim.pause(); anim.currentTime = sec * 1000; } catch (e) {}
          });
        }
        if (typeof window.__portaSeekFrame === "function") {
          await window.__portaSeekFrame(${i}, ${fps});
        }
        await new Promise(function(r){ requestAnimationFrame(function(){ r(true); }); });
        return true;
      })()`;
      await withStepTimeout(win.webContents.executeJavaScript(seekScript, true), 1500, `frame_${i}`);
      const image = await withStepTimeout(win.webContents.capturePage(), 2500, `capture_${i}`);
      const resized =
        image.getSize().width !== width || image.getSize().height !== height
          ? image.resize({ width, height })
          : image;
      await onFramePng(i, resized.toPNG());
    }

    return { blockedRequests: [...blockedSet] };
  } finally {
    isolatedSession.webRequest.onBeforeRequest(null);
    if (!win.isDestroyed()) {
      win.destroy();
    }
  }
}
