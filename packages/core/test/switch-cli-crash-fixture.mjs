import { DatabaseSync } from 'node:sqlite';
import { promises as fs } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { openSwitchCli } from '../dist/switch-cli.js';

const [dir, home, stage, verb] = process.argv.slice(2);
const db = new DatabaseSync(path.join(dir, 'state.sqlite'));
db.exec('PRAGMA journal_mode=WAL');
const service = await openSwitchCli(db, dir, home);
service.origin('http://127.0.0.1:18791');
const p =
  verb === 'rotate'
    ? undefined
    : await service.preview([{ client: 'gemini', mode: 'gateway', model: 'group/qa' }]);
const rename = fs.rename;
let renamed = 0;
fs.rename = async (a, b) => {
  if (stage === 'before') process.exit(73);
  await rename(a, b);
  renamed++;
  if ((stage === 'partial' && renamed === 1) || (stage === 'after' && renamed === 2)) process.exit(73);
};
syncBuiltinESMExports();
if (verb === 'rotate') await service.rotate();
else await service.apply(p.previewId);
throw Error('Expected to stop immediately after an owned test-file transition');
