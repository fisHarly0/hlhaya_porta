import { useEffect, useRef, useState } from 'react';
import { requireBridge, type DaemonConnectionConfig } from '../../shared/daemon-client';
import { Button } from '../../ui';
export function DiagnosticsPanel({ conn, sid }: { conn: DaemonConnectionConfig; sid: string }) {
  const [limit, setLimit] = useState('20'),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const live = useRef(true),
    locked = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  async function save() {
    const n = Number(limit);
    if (locked.current || conn.mode !== 'desktop' || !Number.isInteger(n) || n < 1 || n > 100) return;
    locked.current = true;
    setBusy(true);
    setNotice('');
    try {
      const result = await requireBridge().exportDiagnostics(sid, n);
      if (live.current) setNotice(result.saved ? '已保存 ' + (result.filename || '诊断包') : '已取消保存。');
    } catch (e) {
      if (live.current) setNotice('导出失败。' + String(e));
    } finally {
      locked.current = false;
      if (live.current) setBusy(false);
    }
  }
  return (
    <section className="ext-block" aria-label="脱敏诊断包">
      <h3>本地诊断包</h3>
      {conn.mode === 'desktop' ? (
        <form
          className="studio-row"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label>
            最近记录数
            <input
              aria-label="最近诊断记录数"
              className="ui-input"
              required
              type="number"
              step={1}
              min={1}
              max={100}
              disabled={busy}
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
            />
          </label>
          <Button type="submit" disabled={busy}>
            导出脱敏诊断
          </Button>
        </form>
      ) : (
        <p>请在桌面端打开当前工作区，由系统保存对话框导出诊断包。</p>
      )}
      <p>包含守护进程健康、渠道熔断、路由组冷却、数据库迁移版本及当前工作区索引摘要。</p>
      {notice && (
        <p role="status" data-diagnostic-result>
          {notice}
        </p>
      )}
    </section>
  );
}
