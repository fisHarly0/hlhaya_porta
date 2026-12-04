import { app, dialog } from 'electron';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { startShell } from './shell.js';

app.setName('hlhaya porta');
const profile=process.env.HLHAYA_PORTA_PROFILE_DIR;
if(profile && !path.isAbsolute(profile)) throw Error('PROFILE_MUST_BE_ABSOLUTE');
const dataDir = profile ?? path.join(app.getPath('appData'), 'hlhaya_porta');
mkdirSync(dataDir, { recursive: true });
app.setPath('userData', dataDir);
app.setPath('sessionData', dataDir);
const quitRequested = process.argv.includes('--quit');
if (!app.requestSingleInstanceLock()) app.quit();
else if (quitRequested) app.exit(0);
else {
  const starting = app.whenReady().then(() => startShell(dataDir, process.env.HLHAYA_PORTA_CONFIG));
  let shuttingDown = false;
  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--quit')) {
      app.quit();
      return;
    }
    if (!shuttingDown) void starting.then((shell) => shell.reveal()).catch(() => {});
  });
  app.on('before-quit', (event) => {
    event.preventDefault();
    if (shuttingDown) return;
    shuttingDown = true;
    void starting
      .then((shell) => shell.close())
      .then(
        () => app.exit(0),
        () => app.exit(1),
      );
  });
  void starting.catch(() => {
    if (!shuttingDown)
      dialog.showErrorBox('hlhaya porta', '无法启动本地服务或加载工作台，请检查配置和构建产物。');
    app.exit(1);
  });
}
