import { useEffect, useState } from 'react';
import type { WorkspaceAociStatus } from '@hlhaya-porta/contracts';
import { Button, SectionHeader, Tag } from '../ui';
import type { InsightsClient } from './insights-client';
export function AociStatus({ api, sessionId }: { api: InsightsClient; sessionId: string }) {
  const [value, setValue] = useState<WorkspaceAociStatus>();
  const [error, setError] = useState(''),
    [version, setVersion] = useState(0),
    [busy, setBusy] = useState(true);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setValue(undefined);
    setError('');
    api
      .aoci(sessionId)
      .then((v) => {
        if (active) setValue(v);
      })
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [api, sessionId, version]);
  const scanned = value?.status === 'ok';
  const drift =
    scanned &&
    value.missing !== undefined &&
    value.stale !== undefined &&
    value.unbaselined !== undefined &&
    value.orphan !== undefined
      ? value.missing + value.stale + value.unbaselined + value.orphan
      : undefined;
  return (
    <section
      className="ext-block"
      aria-label="当前工作区索引状态"
      data-aoci-workspace={value?.workspaceId}
      data-stage={value?.stage}
      data-drift={drift}
      data-orphan={value?.orphan}
    >
      <SectionHeader
        title="AOCI 只读巡检"
        actions={
          <div className="ext-item-actions">
            {drift !== undefined && (
              <Tag tone={drift === 0 ? 'ok' : 'warn'}>
                {drift === 0 ? '0 漂移 · 已对齐' : `漂移 ${drift} 项`}
              </Tag>
            )}
            <Button size="sm" disabled={busy} onClick={() => setVersion((n) => n + 1)}>
              刷新索引状态
            </Button>
          </div>
        }
      />
      {busy && <p role="status">正在核对工作区索引…</p>}
      {error && <p role="alert">{error}</p>}
      {value && (
        <>
          <p>
            <code>{value.rootPath}</code> · {new Date(value.checkedAt).toLocaleString()}
          </p>
          {scanned ? (
            <dl className="ext-meta">
              <dt>阶段</dt>
              <dd>{value.stage ?? '未知'}</dd>
              <dt>受管文件</dt>
              <dd>{value.managedFiles ?? '未知'}</dd>
              <dt>缺失 / 陈旧 / 未建基线 / 原文件已移除</dt>
              <dd>
                {value.missing ?? '未知'} / {value.stale ?? '未知'} / {value.unbaselined ?? '未知'} /{' '}
                {value.orphan ?? '未知'}
              </dd>
              <dt>读取来源</dt>
              <dd>{value.source ?? '未知'}</dd>
            </dl>
          ) : (
            <p>
              {value.status === 'not_indexed' ? '当前工作区没有索引。' : '当前索引无法读取。'}{' '}
              {value.errorCode}
            </p>
          )}
        </>
      )}
    </section>
  );
}
