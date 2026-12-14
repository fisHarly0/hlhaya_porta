import { useState } from 'react';
import type { PersonalMetric, PersonalReport, UsageReport } from '@hlhaya-porta/contracts';

const day = (ms: number) => new Date(ms).toISOString().slice(0,10);
const digits = new Intl.NumberFormat('zh-Hans');
const n = (value: number | null) => value == null ? '—' : digits.format(value);
export const usd = (v: number | null) => v == null ? '—' : v > 0 && v < .0001 ? '< 0.0001 USD' :
  v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4}) + ' USD';

export function localReport(data: UsageReport): PersonalReport {
  const dates = new Map<string,PersonalMetric>();
  for (const attempt of data.attempts) {
    const stamp = Date.parse(attempt.createdAt);
    if (!Number.isFinite(stamp)) continue;
    const date = day(stamp + 28800000);
    const row = dates.get(date) ?? {requests:0,tokens:0,cost:null};
    row.requests++;
    const u = attempt.usage;
    row.tokens = row.tokens != null && u.usageKnown && u.inputTokens != null && u.outputTokens != null
      ? row.tokens + u.inputTokens + u.outputTokens : null;
    dates.set(date,row);
  }
  return { days:Array.from(dates,([date,row])=>({date,...row})),end:day(Date.now()+28800000),
    models:[], label:'', balance:null, unlimited:false, total:null };
}

function sum(rows:PersonalMetric[], field:'tokens'|'cost') {
  if (rows.some(row => row[field] == null)) return null;
  return rows.reduce((s,r)=>s+(r[field]??0),0);
}

export function ActivityReport({report, official}:{report:PersonalReport; official:boolean}) {
  const [selection,select] = useState('');
  const [byTokens,metric] = useState(false);
  const end = Date.parse(report.end);
  const dates = Array.from({length:official?90:31},(_,i)=>day(end-86400000*i)).reverse();
  const index = new Map(report.days?.map(row=>[row.date,row]));
  const offset = (new Date(dates[0]!).getUTCDay()+6)%7;
  const rows = dates.flatMap(date=>index.get(date)??[]);
  const chosen = dates.includes(selection)?selection:report.end;
  const picked = index.get(chosen);
  const field = byTokens?'tokens':'requests';
  const peak = Math.max(1,...rows.map(d=>d[field]??0));
  const count = official?'请求':'尝试';
  const total=report.total;
  return <>
    {official && <div className="pr-wallet">
      <div><small>{report.label}</small><strong>{report.unlimited?'不限':usd(report.balance)}</strong></div>
      {total && <div><small>密钥累计扣费</small><strong>{usd(total.cost)}</strong>
        <small>{n(total.requests)} 次 · {n(total.tokens)} tokens</small></div>}
    </div>}
    {report.days ? <>
      <div className="pr-row">
        <h3>近 {dates.length} 天</h3>
        <button type="button" aria-pressed={byTokens} onClick={()=>metric(!byTokens)}>按{byTokens?' Tokens':count}显示 ⇅</button>
      </div>
      <div className="pr-numbers">
        <div><small>活跃天数</small><strong>{rows.filter(r=>r.requests>0).length}</strong></div>
        <div><small>{count}次数</small><strong>{n(rows.reduce((s,r)=>s+r.requests,0))}</strong></div>
        <div><small>{official?'Tokens':'输入 + 输出'}</small><strong>{n(sum(rows,'tokens'))}</strong></div>
        {official && <div><small>实际扣费</small><strong>{usd(sum(rows,'cost'))}</strong></div>}
      </div>
      <div className="pr-map">
        <div className="pr-week">{['一','','三','','五','','日'].map((d,i)=><span key={i}>{d}</span>)}</div>
        <div className="pr-grid" role="group" aria-label="每日用量">
          {Array.from({length:offset},(_,i)=><span key={i}/>)}
          {dates.map(date=>{
            const row=index.get(date), v=row?.[field];
            const label=date+'  '+(!row?'无记录':v==null?'未知':n(v)+(byTokens?' tokens':' 次'));
            return <button type="button" key={date} aria-pressed={date===chosen} title={label} aria-label={label}
              onClick={()=>select(date)} onFocus={()=>select(date)}
              style={{background:row && v==null?'repeating-linear-gradient(45deg, transparent 0 3px, var(--term-line) 3px 5px)':
                'color-mix(in srgb, var(--pr-color) '+(!v?0:(27+Math.sqrt(v/peak)*73))+'%, var(--pr-quiet))'}}/>;
          })}
        </div>
      </div>
      <div className="pr-row"><small>{dates[0]} — {report.end} · UTC+8</small><small>少　<span className="pr-scale"/>　多</small></div>
      <p className="pr-selected" aria-live="polite">{chosen}　{picked?n(picked.requests)+' 次　'+n(picked.tokens)+' tokens'+(official?'　'+usd(picked.cost):''):'无记录'}</p>
    </>:<p>暂时没有逐日统计，可稍后刷新。</p>}
    {report.models.length>0 && <>
      <h3>模型用量 <small>近 90 天 · 按请求次数</small></h3>
      <table><thead><tr><th>模型</th><th>次数</th><th>Tokens</th><th>实际扣费</th></tr></thead>
        <tbody>{report.models.map((m,i)=><tr key={i}><td>{m.model}</td><td>{n(m.requests)}</td><td>{n(m.tokens)}</td><td>{usd(m.cost)}</td></tr>)}</tbody>
      </table>
    </>}
    <small>{official?'用量按当前密钥统计，钱包余额属于账户。':'本机工作区按请求尝试统计，包含重试。'} 缺失的数值显示为 —。</small>
  </>;
}
