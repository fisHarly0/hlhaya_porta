import { app, dialog } from 'electron';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { startShell } from './shell.js';

app.setName('hlhaya porta');
const dataDir = path.join(app.getPath('appData'), 'hlhaya_porta');
mkdirSync(dataDir, { recursive: true });
app.setPath('userData', dataDir);
app.setPath('sessionData', app.getPath('userData'));
let shell: Awaited<ReturnType<typeof startShell>> | undefined;
let exiting = false;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => shell?.reveal());
  app.on('before-quit', (e) => {
    if (exiting || !shell) return;
    exiting = true;
    e.preventDefault();
    void shell.close().finally(() => app.quit());
  });
  app
    .whenReady()
    .then(async () => {
      shell = await startShell(app.getPath('userData'), process.env.HLHAYA_PORTA_CONFIG);
    })
    .catch(() => {
      dialog.showErrorBox('hlhaya porta', '无法启动本地服务。请检查渠道配置与数据目录。');
      app.quit();
    });
}
