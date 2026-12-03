import { workerData, parentPort } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { NativeLedger } from '../dist/native-ledger.js';
import { LocalMediaAdapter } from '@hlhaya-porta/media-channels';

const { file, task, index, start, channels } = workerData;
const db = new DatabaseSync(file, { timeout: 3000 });
const ledger = new NativeLedger(db);
parentPort.postMessage('ready');
Atomics.wait(new Int32Array(start), 0, 0, 5000);
try {
  const slot = ledger.change(task, (row, log) => {
    const target = row.spec.steps[index].targets[0];
    const attempt = ledger.reserve(row, target, index);
    log('launching', { index }, attempt);
    return attempt;
  });
  const adapter = new LocalMediaAdapter(channels);
  const receipt = await adapter.submit(
    {
      strictPin: true,
      kind: 'image',
      channelId: 'A',
      model: 'A-model',
      pinnedUpstreamModel: 'A-model',
      idempotencyKey: slot.idempotencyKey,
      prompt: 'fixture',
      params: { width: 16, height: 16, count: 1 },
    },
    [],
    {
      beforeSend: () =>
        ledger.change(task, (row, log) => {
          const a = row.attempts.find((x) => x.id === slot.id);
          if (!a?.held || a.crossed) throw Error('INVALID_SLOT');
          a.crossed = true;
          log('outbound_authorized', { index }, a);
        }),
    },
  );
  if (receipt.status !== 'completed') throw Error('EXPECTED_RECEIPT');
  ledger.change(task, (row, log) => {
    const a = row.attempts.find((x) => x.id === slot.id);
    ledger.settle(row, a, true);
    a.status = 'completed';
    log('media_receipt', { index }, a);
  });
  parentPort.postMessage('received');
} catch (e) {
  parentPort.postMessage(e.code ?? e.message);
} finally {
  db.close();
}
