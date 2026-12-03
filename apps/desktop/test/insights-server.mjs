import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { startInsightsModel } from './insights-model.mjs';

const dir = process.argv[2];
const model = await startInsightsModel(path.join(dir, 'model-steps.ndjson'));
let closing = false;
async function finish() {
  if (closing) return;
  closing = true;
  await model.close();
  await writeFile(
    path.join(dir, 'fixture-report.json'),
    JSON.stringify({
      errors: model.errors,
      requests: model.requests.map(({ label, index, tools }) => ({ label, index, tools })),
    }),
  );
  if (process.connected) process.disconnect();
}
process.once('message', finish);
process.once('disconnect', finish);
process.send({ root: model.root });
