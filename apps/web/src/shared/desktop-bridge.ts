import type { PortaDesktopBridge, QueuedInputItem } from "@hlhaya-porta/contracts";
export type { PortaDesktopBridge, QueueEntryView, QueueOperation, RuntimeDaemonEvent, DesktopHostStatus } from "@hlhaya-porta/contracts";
export type DaemonTransportMode = "mock" | "live" | "desktop";
export interface DaemonConnectionConfig { mode: DaemonTransportMode; baseUrl: string; bootToken: string }
declare global {
  interface Window {
    porta?: PortaDesktopBridge;
  }
}

export function hasDesktopBridge(): boolean {
  return typeof window !== "undefined" && Boolean(window.porta);
}


export function normalizeQueueItem(item: QueuedInputItem) { return item; }
const key = "hlhaya_porta.daemon_conn.v1";
export function loadConnectionConfig(): DaemonConnectionConfig {
  const cfg: DaemonConnectionConfig = {mode: hasDesktopBridge() ? "desktop" : "mock", baseUrl:"http://127.0.0.1:18790", bootToken:""};
  try {
    if (hasDesktopBridge()) { localStorage.removeItem(key); return cfg; }
    const parsed = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (parsed.mode === "live") cfg.mode = "live";
    if (typeof parsed.baseUrl === "string") cfg.baseUrl = parsed.baseUrl;
    if (typeof parsed.bootToken === "string") cfg.bootToken = parsed.bootToken;
  } catch { /* 受限存储时使用本次会话默认值。 */ }
  return cfg;
}
export function saveConnectionConfig(cfg: DaemonConnectionConfig) {
  try { if (hasDesktopBridge()) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(cfg)); } catch {}
}
