import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {SessionFts} from '../dist/session-fts.js';

function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`
    CREATE TABLE sessions (id TEXT, title TEXT,workspace_path TEXT,updated_at TEXT,deleted_at TEXT,pinned_at TEXT);
    CREATE TABLE messages (id TEXT,session_id TEXT,ordinal INTEGER,role TEXT,commit_state TEXT);
    CREATE TABLE message_parts (message_id TEXT,n INTEGER,payload TEXT);
    INSERT INTO sessions VALUES ('s','历史对话',NULL,'2026-12-14',NULL,NULL);
  `);
  const fts=new SessionFts(db);
  fts.initAndBackfill();
  const add=(id,text)=>{
    db.prepare("INSERT INTO messages VALUES (?,'s',?,'assistant','committed')").run(String(id),id);
    db.prepare('INSERT INTO message_parts VALUES (?,1,?)').run(String(id),JSON.stringify({type:'text',text}));
    fts.indexMessage('s',String(id));
  };
  return {db,fts,add};
}

test('中文连续词不被散落的二元组误匹配，保留多关键词检索',t=>{
  const {fts,add}=fixture(t);
  add(1,'海风吹来，风铃很响');
  add(2,'收藏海风铃');
  assert.deepEqual(fts.search('海风铃').map(x=>x.ordinal),[2]);
  assert.equal(fts.search('海风 风铃').length,2);
});

test('引号只找连续原文，保留符号、大小写及消息定位',t=>{
  const {fts,add}=fixture(t);
  add(1,'Porta version new release 1000');
  add(2,'文'.repeat(170)+'Porta Release 100%_ 🔖');
  assert.deepEqual(fts.search('"porta release"').map(x=>x.messageId),['2']);
  assert.deepEqual(fts.search('“100%_”').map(x=>x.messageId),['2']);
  assert.match(fts.search('"🔖"')[0].snippet,/🔖/u);
  add(3,'🎈');
  assert.equal(fts.search('"🎈"')[0].ordinal,3);
  assert.equal(fts.search('""').length,0);
  assert.equal(fts.search('"历史对话"')[0].matchedIn,'title');
});

test('索引未清理时也要排除回收站、未完成、已撤销和跨会话的消息',t=>{
  const {db,fts,add}=fixture(t);
  add(1,'旧片段');
  for(const sql of [
    "UPDATE messages SET commit_state='interrupted_partial'",
    "UPDATE messages SET commit_state='committed',session_id='other'",
    "UPDATE messages SET session_id='s',role='system'",
    "UPDATE messages SET role='assistant'; UPDATE sessions SET deleted_at='today'",
    "UPDATE sessions SET deleted_at=NULL; DELETE FROM messages",
  ]) {
    db.exec(sql);
    for(const q of ['旧片段','"旧片段"']) assert.equal(fts.search(q).length,0,sql);
  }
});
