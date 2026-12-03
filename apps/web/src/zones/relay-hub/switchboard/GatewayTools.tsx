import { useState } from 'react';
import { gatewayTemplate } from '@hlhaya-porta/contracts';
import { Button, SectionHeader } from '../../../ui';
import type { BoardOps } from './Switchboard';
import type { BoardClient } from '../../../shared/switchboard-client';
type Probe = Awaited<ReturnType<BoardClient['probe']>>;
export function GatewayTools({ state, api, busy, perform }: BoardOps) {
  const [report, setReport] = useState<Probe>(),
    [rotation, setRotation] = useState(false),
    [notice, setNotice] = useState('');
  const origin = state.gateway.origin;
  const curl = gatewayTemplate('curl', origin),
    env = gatewayTemplate('env', origin);
  async function copy(kind: 'curl' | 'env') {
    try {
      await api.copyTemplate(kind, origin);
      setNotice('已复制命令模板。');
    } catch {
      setNotice('无法访问剪贴板，请选择下方命令手动复制。');
    }
  }
  return (
    <>
      <section className="ext-block">
        <SectionHeader title="本机推理网关" />
        <code data-gateway-origin>{origin}</code>
        <p className="sb-note">模板中的 PORTA_GW_TOKEN 引用本机推理令牌。</p>
        <div className="sb-actions">
          <Button size="sm" onClick={() => void copy('curl')}>
            复制 curl 模板
          </Button>
          <Button size="sm" onClick={() => void copy('env')}>
            复制环境变量模板
          </Button>
          <Button size="sm" disabled={busy} onClick={() => setRotation(true)}>
            轮换推理令牌
          </Button>
        </div>
        <details>
          <summary>查看命令模板</summary>
          <pre>{curl + '\n' + env}</pre>
        </details>
        {rotation && (
          <div className="sb-preview">
            <p>已接管的客户端将写入新令牌，旧令牌随即失效。</p>
            <Button
              disabled={busy}
              onClick={() =>
                void perform(
                  () => api.rotate(),
                  () => {
                    setRotation(false);
                    setNotice('推理令牌已轮换。');
                  },
                )
              }
            >
              确认轮换
            </Button>
            <Button disabled={busy} onClick={() => setRotation(false)}>
              保留现有令牌
            </Button>
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
      </section>
      <section className="ext-block">
        <SectionHeader
          title="本机 Magpie"
          actions={
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void perform(() => api.probe(), setReport, false)}
            >
              探测 3425 服务
            </Button>
          }
        />
        {report && (
          <>
            <p>
              {report.available ? '服务可用' : '服务不可用'} · {report.models.length} 个模型
            </p>
            {report.models.length > 0 && <p>{report.models.map((m) => m.id).join('、')}</p>}
            {report.quotas.map((q, i) => (
              <p key={i}>
                {q.name} · {q.usedPercent === undefined ? '用量未知' : '已用 ' + q.usedPercent + '%'}
                {q.resetsAt && ' · 重置 ' + new Date(q.resetsAt).toLocaleString()}
              </p>
            ))}
            {!report.quotas.length && <p>暂无可读配额窗口。</p>}
          </>
        )}
      </section>
    </>
  );
}
