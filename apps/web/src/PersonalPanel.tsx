import { useEffect, useRef, useState } from 'react';
import type { PersonalCommand, PersonalReport, PersonalResult } from '@hlhaya-porta/contracts';
import { insightsClient } from './shared/insights-client';
import type { DaemonConnectionConfig } from './shared/daemon-client';
import { ActivityReport, localReport } from './PersonalReport';
import { PlazaPanel } from './PlazaPanel';
import './personal.css';

type Authorized = Extract<PersonalResult,{kind:'ready'}>;
type Screen = 'local' | 'official' | 'plaza' | 'chat';

export function PersonalPanel({
  conn,
  initialTab = 'local',
  close,
}: {
  conn: DaemonConnectionConfig;
  initialTab?: 'local' | 'official' | 'plaza';
  close: () => void;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const log=useRef<HTMLDivElement>(null);
  const revision=useRef(0);
  const [screen,show]=useState<Screen>(initialTab);

  useEffect(() => {
    if (!auth) show(initialTab);
    // Only jump tabs when caller explicitly changes initialTab
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab]);
  const [local,setLocal]=useState<PersonalReport>();
  const [auth,setAuth]=useState<Authorized>();
  const [model,setModel]=useState('');
  const [draft,edit]=useState('');
  const [lines,setLines]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState('');
  const [reload,refresh]=useState(0);
  const rpc=window.porta?.personal;

  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>{
      revision.current++;
      el.close();
      void rpc?.({action:'logout'}).catch(()=>{});
      void window.porta?.plaza?.({action:'logout'}).catch(()=>{});
    };
  },[rpc]);

  useEffect(()=>{
    if(screen!=='local' || conn.mode==='mock') return;
    let current=true;
    setLocal(undefined);
    insightsClient(conn).usage({hours:744}).then(data=>{
      if(current) setLocal(localReport(data));
    }).catch(()=>{ if(current) fail('无法读取本机用量，请检查工作区连接。'); });
    return ()=>{ current=false; };
  },[screen,conn,reload]);

  useEffect(()=>{
    if(log.current) log.current.scrollTop=log.current.scrollHeight;
  },[lines,screen]);

  function reset() {
    setAuth(undefined); setLines([]); edit(''); setModel(''); show('official');
    setLocal(undefined); setBusy(false); fail('');
    if(input.current) input.current.value='';
  }
  function logout() {
    revision.current++;
    reset();
    void rpc?.({action:'logout'}).catch(()=>fail('无法确认本机授权已清除，请退出应用。'));
  }
  async function run(cmd:PersonalCommand) {
    if(!rpc || busy) return;
    const stamp=++revision.current;
    setBusy(true); fail('');
    try {
      const result=await rpc(cmd);
      if(stamp!==revision.current) return;
      if(result.kind==='closed') { reset(); return; }
      if(result.kind==='error') {
        if(result.denied) reset();
        if(cmd.action==='refresh') setAuth(old=>old && {...old,report:null});
        fail(result.message); return;
      }
      if(result.kind==='ready') {
        setLocal(undefined); setAuth(result);
        setModel(old=>result.models.includes(old)?old:result.models[0]!);
        show('official');
      }
      if(result.kind==='answer' && cmd.action==='ask') {
        setLines(old=>[...old,cmd.text,result.text]); edit('');
        setAuth(old=>old && {...old,report:null});
      }
      if(result.kind==='answer' && cmd.action==='clear') { setLines([]); edit(''); }
    } catch {
      if(stamp===revision.current) { logout(); fail('无法连接桌面端，请重新打开个人记录。'); }
    } finally { if(stamp===revision.current) setBusy(false); }
  }

  return <dialog ref={dialog} className="personal" aria-label="个人记录" onCancel={close}
    onKeyDown={e=>e.stopPropagation()}>
    <header className="pr-row">
      <h2>个人记录</h2>
      <div className="pr-tools">
        {auth && <button onClick={logout}>退出授权</button>}
        <button aria-label="关闭个人记录" onClick={close}>关闭</button>
      </div>
    </header>
    <div className="pr-row pr-tabs">
      <div className="pr-tools">
        {(auth?(['official','chat'] as const):(['local','official','plaza'] as const)).map(tab=>
          <button key={tab} disabled={busy} aria-pressed={screen===tab} onClick={()=>{
            show(tab); fail('');
            if(tab==='official' && auth && !auth.report) void run({action:'refresh',session:auth.session});
          }}>{tab==='local'?'本机记录':tab==='official'?'hlhaya':tab==='plaza'?'模型广场':'官方对话'}</button>)}
      </div>
      {screen==='local' && conn.mode!=='mock' && <button onClick={()=>{fail('');refresh(i=>i+1);}}>刷新</button>}
      {screen==='official' && auth && <button disabled={busy} onClick={()=>run({action:'refresh',session:auth.session})}>刷新</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">{screen==='chat'?'正在等待回复…':'正在读取官方服务…'}</p>}
    {screen==='local' && (conn.mode==='mock'?<div className="pr-empty-card"><strong>本地预览态无真实用量记录</strong><p>连接桌面宿主或本地 Core Daemon 后，此处会按 31 天热力图展示你的真实调用量、缓存命中率与模型分布。</p></div>:
      local?<ActivityReport report={local} official={false}/>:!error && <p>正在读取本机记录…</p>)}
    {screen==='official' && !auth && (rpc?<form className="pr-auth" onSubmit={e=>{
      e.preventDefault();
      const key=input.current!.value.trim();
      input.current!.value='';
      if(!/^[!-~]{1,1024}$/.test(key)) { fail('请输入有效的个人密钥。'); return; }
      void run({action:'authorize',key});
    }}>
      <h3>连接 hlhaya</h3>
      <p>使用个人密钥读取模型、余额和用量。官方对话仅发送到 api.hlhaya.cn，不会带入本机工作区或修改 CLI。</p>
      <input ref={input} required type="password" autoComplete="off" placeholder="输入个人 API Key" aria-label="个人密钥" maxLength={1024}/>
      <button className="pr-primary" disabled={busy}>授权并查看</button>
      <small>关闭此窗口会清除本次授权和官方对话。站点密钥仍然有效。</small>
    </form>:<p>请在新版桌面应用中使用官方服务。</p>)}
    {screen==='official' && auth && <>
      <div className="pr-row"><small>当前密钥 · {auth.models.length} 个可用模型</small>
        <button className="pr-primary" disabled={busy} onClick={()=>show('chat')}>打开官方对话</button></div>
      {auth.report?<ActivityReport report={auth.report} official/>:!busy && <p>余额与统计暂不可用，请刷新重试。</p>}
    </>}
    {screen==='plaza' && !auth && (
      <PlazaPanel onFallbackPersonalKey={()=>{ show('official'); fail(''); }} />
    )}
    {screen==='chat' && auth && <>
      <div className="pr-row">
        <select value={model} disabled={busy} aria-label="官方模型" onChange={e=>setModel(e.target.value)}>
          {auth.models.map(m=><option key={m}>{m}</option>)}
        </select>
        <button disabled={busy} onClick={()=>run({action:'clear',session:auth.session})}>新对话</button>
      </div>
      <div className="pr-log" role="log" ref={log}>
        {!lines.length && <p>从这里开始新对话。只发送当前问题和最近十轮问答。</p>}
        {lines.map((text,i)=><p key={i} className={i%2===0?'pr-question':''}>{text}</p>)}
      </div>
      <textarea rows={3} value={draft} maxLength={8000} disabled={busy} aria-label="消息内容"
        placeholder="发送消息…" onChange={e=>edit(e.target.value)}/>
      <div className="pr-row"><small>关闭窗口即清除会话 · 发送可能计费</small>
        <button className="pr-primary" disabled={busy || !draft.trim()}
          onClick={()=>run({action:'ask',session:auth.session,model,text:draft.trim()})}>发送</button></div>
    </>}
  </dialog>;
}
