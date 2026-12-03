import { useState } from 'react';
import { gatewayTemplate } from '@hlhaya-porta/contracts';
import { Button, Tag } from '../../../ui';
import type { BoardOps } from './Switchboard';
import type { BoardClient } from '../../../shared/switchboard-client';

type Probe = Awaited<ReturnType<BoardClient['probe']>>;

export function GatewayTools({ state, api, busy, perform }: BoardOps) {
  const [report, setReport] = useState<Probe>();
  const [rotation, setRotation] = useState(false);
  const [notice, setNotice] = useState('');
  const origin = state.gateway.origin;
  const curl = gatewayTemplate('curl', origin);
  const env = gatewayTemplate('env', origin);

  async function copy(kind: 'curl' | 'env') {
    try {
      await api.copyTemplate(kind, origin);
      setNotice('已复制命令模板。');
    } catch {
      setNotice('无法访问剪贴板，请展开命令模板手动复制。');
    }
  }

  return (
    <section className="sb-utility-card" aria-label="本机网关与协同探测">
      <div className="sb-gateway-bar">
        <div className="sb-gateway-ident">
          <strong>本机推理网关</strong>
          <code data-gateway-origin>{origin}</code>
          <Tag tone="ok">在线</Tag>
        </div>
        <div className="sb-actions">
          <Button size="sm" variant="quiet" onClick={() => void copy('curl')}>
            复制 curl 模板
          </Button>
          <Button size="sm" variant="quiet" onClick={() => void copy('env')}>
            复制环境变量模板
          </Button>
          <Button size="sm" variant="quiet" disabled={busy} onClick={() => setRotation(true)}>
            轮换推理令牌
          </Button>
          <Button
            size="sm"
            variant="quiet"
            disabled={busy}
            onClick={() => void perform(() => api.probe(), setReport, false)}
          >
            探测 3425 服务
          </Button>
        </div>
      </div>

      <details className="sb-fold">
        <summary>查看网关接入命令（PORTA_GW_TOKEN）</summary>
        <pre className="ui-code-block">{curl + '\n' + env}</pre>
      </details>

      {rotation && (
        <div className="sb-preview">
          <p>已接管的本机 CLI 客户端将同步写入新令牌，旧令牌随即失效。</p>
          <div className="sb-actions">
            <Button
              size="sm"
              variant="primary"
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
            <Button size="sm" disabled={busy} onClick={() => setRotation(false)}>
              保留现有令牌
            </Button>
          </div>
        </div>
      )}

      {notice && (
        <p role="status" className="ext-status-line">
          {notice}
        </p>
      )}

      {report && (
        <div className="sb-probe-box">
          <div className="sb-gateway-ident">
            <strong>本机 Magpie (3425)</strong>
            <Tag tone={report.available ? 'ok' : 'warn'}>
              {report.available ? '服务可用' : '服务不可用'} · {report.models.length} 个模型
            </Tag>
          </div>
          {report.models.length > 0 && (
            <p className="sb-note mono">{report.models.map((m) => m.id).join('、')}</p>
          )}
          {report.quotas.map((q, i) => (
            <p key={i} className="sb-note">
              {q.name} · {q.usedPercent === undefined ? '用量未知' : '已用 ' + q.usedPercent + '%'}
              {q.resetsAt && ' · 重置 ' + new Date(q.resetsAt).toLocaleString()}
            </p>
          ))}
          {!report.quotas.length && <p className="sb-note">暂无可读配额窗口。</p>}
        </div>
      )}
    </section>
  );
}
