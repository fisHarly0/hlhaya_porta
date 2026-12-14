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
const fallback = "http://127.0.0.1:18790";

// 仅持久化连接参数。旧版本存过启动令牌，读取时就迁移，避免等用户下次点保存。
function savedAddress(value: unknown) {
  if (typeof value !== "string") return fallback;
  try {
    const u = new URL(value);
    if (["http:", "https:"].includes(u.protocol) && !u.username && !u.password &&
        !u.search && !u.hash && u.pathname === "/") return u.origin;
  } catch { /* 用户可能还在输入地址。 */ }
  return fallback;
}

export function loadConnectionConfig(): DaemonConnectionConfig {
  const cfg: DaemonConnectionConfig = {
    mode: hasDesktopBridge() ? "desktop" : "mock", baseUrl: fallback, bootToken: "",
  };
  try {
    if (hasDesktopBridge()) { localStorage.removeItem(key); return cfg; }
    const raw = localStorage.getItem(key);
    if (!raw) return cfg;
    const parsed = JSON.parse(raw);
    if (parsed?.mode === "live") cfg.mode = "live";
    cfg.baseUrl = savedAddress(parsed?.baseUrl);
    localStorage.removeItem(key);
    saveConnectionConfig(cfg);
  } catch {
    try { localStorage.removeItem(key); } catch { /* 存储被禁用时只使用内存。 */ }
  }
  return cfg;
}

export function saveConnectionConfig({ mode, baseUrl }: DaemonConnectionConfig) {
  try {
    if (hasDesktopBridge()) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify({ mode, baseUrl: savedAddress(baseUrl) }));
  } catch { /* 受限存储不影响当前页面连接。 */ }
}
