import type { DatabaseSync } from 'node:sqlite';
import type {
  StoryboardProject,
  StudioAsset,
  StudioJob,
  StudioRecipeRecord,
} from '@hlhaya-porta/contracts';
import { mediaAssert } from './studio-cas.js';
export class StudioStore {
  constructor(private db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS studio_jobs(id TEXT PRIMARY KEY,workspace TEXT NOT NULL,request_key TEXT UNIQUE NOT NULL,signature TEXT NOT NULL,body TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS studio_jobs_workspace ON studio_jobs(workspace);
  CREATE TABLE IF NOT EXISTS studio_assets(id TEXT PRIMARY KEY,workspace TEXT NOT NULL,sha TEXT NOT NULL,job TEXT,body TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS studio_assets_workspace ON studio_assets(workspace);
  CREATE TABLE IF NOT EXISTS studio_parents(asset TEXT NOT NULL,position INTEGER NOT NULL,parent TEXT NOT NULL,role TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(asset,position));
  CREATE TABLE IF NOT EXISTS studio_audit(job TEXT NOT NULL,at TEXT NOT NULL,event TEXT NOT NULL,detail TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS studio_storyboards(workspace TEXT PRIMARY KEY,body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS studio_recipes(id TEXT PRIMARY KEY,workspace TEXT NOT NULL,name TEXT NOT NULL,body TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS studio_recipes_workspace ON studio_recipes(workspace);`);
  }
  private tx<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  existing(key: string, workspace: string, signature: string): StudioJob | undefined {
    const row = this.db.prepare('SELECT * FROM studio_jobs WHERE request_key=?').get(key);
    if (!row) return;
    mediaAssert(row.workspace === workspace && row.signature === signature, 'MEDIA_REQUEST_CONFLICT');
    return JSON.parse(String(row.body));
  }
  intent(job: StudioJob, signature: string) {
    return this.tx(() => {
      const existing = this.existing(job.request.requestId, job.workspaceId, signature);
      if (existing) return { job: existing, fresh: false };
      this.db
        .prepare('INSERT INTO studio_jobs VALUES(?,?,?,?,?)')
        .run(job.id, job.workspaceId, job.request.requestId, signature, JSON.stringify(job));
      this.log(job.id, 'submit_intent', { requestKey: job.request.requestId, signature });
      return { job, fresh: true };
    });
  }
  private log(id: string, event: string, detail: object) {
    this.db
      .prepare('INSERT INTO studio_audit VALUES(?,?,?,?)')
      .run(id, new Date().toISOString(), event, JSON.stringify(detail));
  }
  job(id: string, workspace?: string): StudioJob {
    const row = this.db.prepare('SELECT workspace,body FROM studio_jobs WHERE id=?').get(id);
    mediaAssert(row && (!workspace || row.workspace === workspace), 'MEDIA_JOB_NOT_FOUND', 404);
    return JSON.parse(String(row.body));
  }
  jobs(workspace?: string): StudioJob[] {
    const rows = workspace
      ? this.db.prepare('SELECT body FROM studio_jobs WHERE workspace=? ORDER BY rowid DESC').all(workspace)
      : this.db.prepare('SELECT body FROM studio_jobs').all();
    return rows.map((r) => JSON.parse(String(r.body)));
  }
  assets(workspace: string): StudioAsset[] {
    return this.db
      .prepare('SELECT body FROM studio_assets WHERE workspace=? ORDER BY rowid DESC')
      .all(workspace)
      .map((r) => JSON.parse(String(r.body)));
  }
  asset(id: string, workspace: string): StudioAsset {
    const row = this.db
      .prepare('SELECT body FROM studio_assets WHERE id=? AND workspace=?')
      .get(id, workspace);
    mediaAssert(row, 'MEDIA_ASSET_NOT_FOUND', 404);
    return JSON.parse(String(row.body));
  }
  private add(asset: StudioAsset) {
    this.db
      .prepare('INSERT INTO studio_assets VALUES(?,?,?,?,?)')
      .run(asset.id, asset.workspaceId, asset.sha256, asset.sourceJobId ?? null, JSON.stringify(asset));
    for (const [n, ref] of asset.parentRefs.entries())
      this.db
        .prepare('INSERT INTO studio_parents VALUES(?,?,?,?,?)')
        .run(asset.id, n, ref.assetId, ref.role, ref.expectedSha256);
  }
  importAsset(asset: StudioAsset) {
    return this.tx(() => {
      this.add(asset);
      return asset;
    });
  }
  storyboard(workspace: string): StoryboardProject | undefined {
    const row = this.db.prepare('SELECT body FROM studio_storyboards WHERE workspace=?').get(workspace);
    return row ? (JSON.parse(String(row.body)) as StoryboardProject) : undefined;
  }
  saveStoryboard(project: StoryboardProject) {
    return this.tx(() => {
      this.db
        .prepare(
          'INSERT INTO studio_storyboards(workspace,body) VALUES(?,?) ON CONFLICT(workspace) DO UPDATE SET body=excluded.body',
        )
        .run(project.workspaceId, JSON.stringify(project));
      return project;
    });
  }
  recipes(workspace: string): StudioRecipeRecord[] {
    return this.db
      .prepare('SELECT body FROM studio_recipes WHERE workspace=? ORDER BY rowid DESC')
      .all(workspace)
      .map((r) => JSON.parse(String(r.body)) as StudioRecipeRecord);
  }
  saveRecipe(recipe: StudioRecipeRecord): StudioRecipeRecord {
    return this.tx(() => {
      const prev = this.db
        .prepare('SELECT workspace,body FROM studio_recipes WHERE id=?')
        .get(recipe.id);
      if (prev) {
        mediaAssert(prev.workspace === recipe.workspaceId, 'MEDIA_RECIPE_CONFLICT', 409);
        const oldBody = JSON.parse(String(prev.body)) as StudioRecipeRecord;
        const merged: StudioRecipeRecord = { ...recipe, createdAt: oldBody.createdAt };
        this.db
          .prepare('UPDATE studio_recipes SET name=?,body=? WHERE id=? AND workspace=?')
          .run(merged.name, JSON.stringify(merged), merged.id, merged.workspaceId);
        return merged;
      }
      this.db
        .prepare('INSERT INTO studio_recipes(id,workspace,name,body) VALUES(?,?,?,?)')
        .run(recipe.id, recipe.workspaceId, recipe.name, JSON.stringify(recipe));
      return recipe;
    });
  }
  deleteRecipe(id: string, workspace: string): boolean {
    return this.tx(() => {
      const info = this.db
        .prepare('DELETE FROM studio_recipes WHERE id=? AND workspace=?')
        .run(id, workspace);
      return info.changes > 0;
    });
  }
  update(
    id: string,
    event: string,
    apply: (job: StudioJob) => { detail: object; assets?: StudioAsset[] } | undefined,
  ): StudioJob {
    return this.tx(() => {
      const job = this.job(id),
        diff = apply(job);
      if (!diff) return job;
      for (const a of diff.assets ?? []) this.add(a);
      job.updatedAt = new Date().toISOString();
      this.db.prepare('UPDATE studio_jobs SET body=? WHERE id=?').run(JSON.stringify(job), id);
      this.log(id, event, diff.detail);
      return job;
    });
  }
}
