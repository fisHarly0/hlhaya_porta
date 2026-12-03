import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { TeamSpec, TeamRole, TeamCard, CrossWorktreeRequest } from '@hlhaya-porta/contracts';
import { allowTeamWrite, teamConflicts } from '@hlhaya-porta/capability-bus';
import { demand, sha, type TaskRow } from './native-ledger.js';
import { ApiFault } from './store.js';
export const roles = ['engineering', 'ui'] as const;
export interface TeamRow {
  id: string;
  spec: TeamSpec;
  specRev: number;
  roots: Record<TeamRole, string>;
  acks: TeamCard['acks'];
  requests: CrossWorktreeRequest[];
  accepted?: { rev: number; ids: string[] };
  revoked?: boolean;
  version: number;
}
export interface TeamLink {
  team: string;
  role: TeamRole;
  rev: number;
  sequence: number;
  startedHash: string;
  workspace: string;
  task: string;
}
export type NewLink = Omit<TeamLink, 'task' | 'startedHash' | 'workspace'>;
export class TeamLedger {
  constructor(private db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS collab_teams(id TEXT PRIMARY KEY, request_key TEXT UNIQUE NOT NULL, body TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS collab_team_runs(task TEXT PRIMARY KEY,team TEXT NOT NULL,role TEXT NOT NULL,rev INTEGER NOT NULL,sequence INTEGER NOT NULL,startedHash TEXT NOT NULL,workspace TEXT NOT NULL,policy TEXT NOT NULL, UNIQUE(team,role,rev,sequence));
   CREATE TABLE IF NOT EXISTS collab_team_audit(team TEXT NOT NULL,seq INTEGER NOT NULL,event TEXT NOT NULL,detail TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(team,seq));`);
  }
  private tx<T>(f: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = f();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  get(id: string): TeamRow {
    const row = this.db.prepare('SELECT body FROM collab_teams WHERE id=?').get(id);
    if (!row) throw new ApiFault(404, 'TEAM_NOT_FOUND');
    return JSON.parse(String(row.body));
  }
  ids() {
    return this.db
      .prepare('SELECT id FROM collab_teams ORDER BY rowid DESC')
      .all()
      .map((r) => String(r.id));
  }
  create(spec: TeamSpec, roots: TeamRow['roots']) {
    return this.tx(() => {
      const old = this.db.prepare('SELECT id FROM collab_teams WHERE request_key=?').get(spec.requestId);
      if (old) {
        const created = this.db
          .prepare('SELECT detail FROM collab_team_audit WHERE team=? AND seq=1')
          .get(String(old.id));
        demand(
          created && sha(JSON.stringify(spec)) === JSON.parse(String(created.detail)).specHash,
          'REQUEST_CONFLICT',
        );
        return String(old.id);
      }
      const at = new Date().toISOString(),
        id = randomUUID();
      const row: TeamRow = {
        id,
        spec,
        specRev: 1,
        roots,
        acks: { engineering: { specRev: 1, at }, ui: { specRev: 1, at } },
        requests: [],
        version: 1,
      };
      this.db.prepare('INSERT INTO collab_teams VALUES(?,?,?)').run(id, spec.requestId, JSON.stringify(row));
      this.log(id, 'created', { specHash: sha(JSON.stringify(spec)) });
      return id;
    });
  }
  private log(id: string, event: string, detail: object) {
    this.db
      .prepare(
        'INSERT INTO collab_team_audit SELECT ?,coalesce(max(seq),0)+1,?,?,? FROM collab_team_audit WHERE team=?',
      )
      .run(id, event, JSON.stringify(detail), new Date().toISOString(), id);
  }
  change(id: string, rev: number, event: string, apply: (row: TeamRow) => object) {
    return this.tx(() => {
      const row = this.get(id);
      demand(row.specRev === rev, 'STALE_POLICY');
      const detail = apply(row);
      row.version++;
      this.db.prepare('UPDATE collab_teams SET body=? WHERE id=?').run(JSON.stringify(row), id);
      this.log(id, event, detail);
      return row;
    });
  }
  link(task: string) {
    return this.db.prepare('SELECT * FROM collab_team_runs WHERE task=?').get(task) as unknown as
      | TeamLink
      | undefined;
  }
  runs(team: string) {
    return this.db
      .prepare('SELECT * FROM collab_team_runs WHERE team=? ORDER BY rowid')
      .all(team) as unknown as TeamLink[];
  }
  // 由 NativeLedger.create 的同一事务调用。绑定完成前任何其它连接都看不见 child。
  attach(newLink: NewLink, task: string, workspace: string, startedHash: string) {
    const r = this.get(newLink.team);
    this.authorized(r, newLink.role, newLink.rev);
    demand(r.roots[newLink.role] === workspace, 'WORKSPACE_GRANT_REQUIRED');
    this.db
      .prepare(
        'INSERT INTO collab_team_runs(task,team,role,rev,sequence,startedHash,workspace,policy) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run(
        task,
        newLink.team,
        newLink.role,
        newLink.rev,
        newLink.sequence,
        startedHash,
        workspace,
        JSON.stringify({ slots: r.spec.slots, owners: r.spec.owners }),
      );
    this.log(r.id, 'role_attached', { ...newLink, task, startedHash, workspace });
  }
  usage(id: string) {
    const r = this.db
      .prepare(
        `SELECT coalesce(sum(json_extract(n.body,'$.budget.held')),0) held,coalesce(sum(json_extract(n.body,'$.budget.spent')),0) spent FROM collab_team_runs l JOIN native_tasks n ON n.id=l.task WHERE l.team=?`,
      )
      .get(id)!;
    return { held: Number(r.held), spent: Number(r.spent) };
  }
  authorized(r: TeamRow, role: TeamRole, rev: number) {
    demand(r.specRev === rev && r.acks[role].specRev === rev, 'TEAM_REVISION_REQUIRED');
    demand(!teamConflicts(r.spec.slots, r.spec.owners).length, 'TEAM_PATH_CONFLICT');
    demand(!r.revoked, 'REVOKED');
    demand(!r.accepted, 'TEAM_ACCEPTED');
    demand(Date.parse(r.spec.expiresAt) > Date.now(), 'GRANT_EXPIRED');
  }
  guard(row: TaskRow, reserving: boolean) {
    const l = this.link(row.id);
    if (!l) return;
    const r = this.get(l.team);
    this.authorized(r, l.role, l.rev);
    demand(row.workspaceKey === l.workspace && r.roots[l.role] === l.workspace, 'WORKSPACE_GRANT_REQUIRED');
    if (reserving) {
      const u = this.usage(l.team);
      demand(u.held + u.spent < r.spec.maxCalls, 'ROOT_LIMIT');
    }
  }
  write(row: TaskRow, path: string) {
    const l = this.link(row.id);
    if (!l) return false;
    const r = this.get(l.team);
    demand(
      r.roots[l.role] === row.workspaceKey && row.workspaceKey === l.workspace,
      'WORKSPACE_GRANT_REQUIRED',
    );
    const origin = JSON.parse(
      String(this.db.prepare('SELECT policy FROM collab_team_runs WHERE task=?').get(row.id)!.policy),
    ) as Pick<TeamSpec, 'slots' | 'owners'>;
    demand(allowTeamWrite(origin.slots, origin.owners, l.role, path), 'OWNER_ROLE_DENIED');
    demand(
      !r.revoked && !r.accepted && allowTeamWrite(r.spec.slots, r.spec.owners, l.role, path),
      'OWNER_ROLE_DENIED',
    );
    return true;
  }
}
