import { useState } from "react";
import { portaClient, type DaemonConnectionConfig } from "../../shared/daemon-client";
import { Button, Tag } from "../../ui";

export function CredentialPanel({ conn, refs }: { conn: DaemonConnectionConfig; refs: string[] }) {
  const [selected, setSelected] = useState(""),
    [value, setValue] = useState(""),
    [notice, setNotice] = useState(""),
    [saving, setSaving] = useState(false);
  const ref = refs.includes(selected) ? selected : refs[0];

  async function save() {
    if (!ref || !value || saving) return;
    setSaving(true);
    const key = value;
    setValue("");
    try {
      await portaClient.saveCredential(conn, ref, key);
      setNotice("凭据已加密保存。");
    } catch {
      setNotice("保存失败，请检查渠道引用。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="sb-utility-card" aria-label="中转渠道凭据">
      <div className="sb-utility-head">
        <strong>更新已有渠道密钥</strong>
        <Tag tone="neutral">DPAPI 加密只写</Tag>
      </div>
      {conn.mode === "live" ? (
        <p className="ext-muted">请在桌面宿主内录入渠道凭据。</p>
      ) : ref ? (
        <form
          className="sb-inline-row"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <select
            aria-label="渠道引用"
            className="ui-select ui-input--mono sb-ref-select"
            value={ref}
            onChange={(e) => {
              setSelected(e.target.value);
              setValue("");
              setNotice("");
            }}
          >
            {refs.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <input
            aria-label="渠道密钥"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            placeholder={`粘贴 ${ref} 新密钥以覆盖更新…`}
            className="ui-input ui-input--mono sb-grow-input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" size="sm" variant="primary" disabled={!value || saving}>
            加密写入
          </Button>
        </form>
      ) : (
        <p className="ext-muted">宿主尚未启用渠道。</p>
      )}
      {notice && (
        <p role="status" className="ext-status-line">
          {notice}
        </p>
      )}
    </section>
  );
}
