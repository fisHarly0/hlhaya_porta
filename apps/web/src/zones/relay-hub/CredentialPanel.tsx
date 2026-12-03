import { useState } from "react";
import { portaClient, type DaemonConnectionConfig } from "../../shared/daemon-client";
import { Button, SectionHeader, Tag } from "../../ui";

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
    <section className="ext-block" aria-label="中转渠道凭据">
      <SectionHeader
        title="中转渠道凭据（Windows DPAPI 只写保险库）"
        actions={<Tag tone="info">渲染层零明文回读</Tag>}
      />
      {conn.mode === "live" ? (
        <p className="ext-muted">请在桌面宿主内录入渠道凭据。</p>
      ) : ref ? (
        <form
          className="ext-inline-bar"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="ext-field-inline">
            <span>渠道引用</span>
            <select
              className="ui-select ui-input--mono"
              value={ref}
              onChange={(e) => {
                setSelected(e.target.value);
                setValue("");
                setNotice("");
              }}
            >
              {refs.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <label className="ext-field-inline ext-field-grow">
            <span>渠道密钥</span>
            <input
              aria-label="渠道密钥"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              placeholder={`输入 ${ref} 对应密钥…`}
              className="ui-input ui-input--mono"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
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
