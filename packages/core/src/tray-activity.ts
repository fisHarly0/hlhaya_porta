import type { DatabaseSync } from 'node:sqlite';

/** 用一次读快照判定优先级。撤权后的未知回执仍占额度，直到人工核销。 */
export function trayActivity(db: DatabaseSync) {
  const row = db.prepare(`
    SELECT
      EXISTS(SELECT 1 FROM studio_jobs WHERE json_extract(body,'$.status')='submit_uncertain')
      OR EXISTS(SELECT 1 FROM native_tasks, json_each(body,'$.attempts') a
        WHERE json_extract(a.value,'$.held')=1 AND json_extract(a.value,'$.status')
          IN ('dispatch_uncertain','submit_uncertain')) AS uncertain,
      (EXISTS(SELECT 1 FROM approvals WHERE status='pending') OR EXISTS(SELECT 1 FROM schedule_proposals WHERE json_extract(body,'$.status')='pending')) AS approval,
      EXISTS(SELECT 1 FROM runs WHERE status IN ('running','waiting_approval'))
      OR EXISTS(SELECT 1 FROM native_tasks WHERE json_extract(body,'$.status')='running')
      OR EXISTS(SELECT 1 FROM studio_jobs WHERE json_extract(body,'$.status')
        IN ('queued','submitting','running')) AS running`).get()!;
  if (row.uncertain) return 'uncertain';
  if (row.approval) return 'approval';
  if (row.running) return 'running';
  return 'idle';
}
