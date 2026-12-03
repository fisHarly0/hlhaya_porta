import type { DatabaseSync } from 'node:sqlite';
export class ExtensionSettings {
  onSafeMode?:()=>void;
  constructor(private db: DatabaseSync) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS extension_preferences(workspace TEXT NOT NULL,kind TEXT NOT NULL,entry TEXT NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),PRIMARY KEY(workspace,kind,entry))',
    );
  }
  safe() {
    return this.enabled('', 'mode', 'safe', false);
  }
  enabled(workspace: string, kind: 'mode' | 'server' | 'skill', id: string, fallback: boolean) {
    const key = process.platform === 'win32' && kind === 'skill' ? id.toUpperCase() : id;
    const row = this.db
      .prepare('SELECT enabled FROM extension_preferences WHERE workspace=? AND kind=? AND entry=?')
      .get(workspace, kind, key);
    return row ? Number(row.enabled) === 1 : fallback;
  }
  set(workspace: string, kind: 'mode' | 'server' | 'skill', id: string, enabled: boolean) {
    const key = process.platform === 'win32' && kind === 'skill' ? id.toUpperCase() : id;
    this.db
      .prepare(
        'INSERT INTO extension_preferences VALUES(?,?,?,?) ON CONFLICT(workspace,kind,entry) DO UPDATE SET enabled=excluded.enabled',
      )
      .run(workspace, kind, key, Number(enabled));
    if(kind==='mode' && key==='safe' && enabled)this.onSafeMode?.();
  }
}
