import { useState } from "react";
import { portaClient, type DaemonConnectionConfig } from "../../shared/daemon-client";
import { SectionHeader } from "../../ui";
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
    <section className="zone-relay-hub">
      <SectionHeader title="中转渠道凭据" />
      {conn.mode === "live" ? (
        <p>请在桌面宿主内录入渠道凭据。</p>
      ) : ref ? (
        <form
          className="rh-vault-box"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label>
            渠道引用
            <select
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
          <label>
            渠道密钥
            <input
              aria-label="渠道密钥"
              type="password"
              autoComplete="new-password"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <button type="submit" disabled={!value || saving}>
            加密写入
          </button>
        </form>
      ) : (
        <p>宿主尚未启用渠道。</p>
      )}
      <p role="status">{notice}</p>
    </section>
  );
}
