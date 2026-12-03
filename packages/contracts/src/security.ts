/**
 * 本地 Daemon 安全守卫与统一响应信封契约
 * 背景：仅监听 127.0.0.1 不能防御浏览器跨站请求或 DNS Rebinding（参考 cc-switch browser_guard 与 cccodroid access）。
 */

export interface DaemonSecurityConfig {
  host: "127.0.0.1";
  port: number;
  /** 每次 Daemon 启动随机生成的会话级令牌，客户端必须通过 Authorization 或 X-Porta-Token 携带 */
  bootToken: string;
  /** 允许的 Origin 前缀白名单（例如桌面壳 app://porta 与本地调试端口），拒绝外部网页 Origin */
  allowedOrigins: string[];
  /** 允许的 Host 头白名单，拦截 DNS Rebinding */
  allowedHosts: string[];
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  retryable: boolean;
  /** 给用户或上层调用方的下一步排障提示 */
  hint?: string;
}

export type ApiEnvelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiErrorPayload };
