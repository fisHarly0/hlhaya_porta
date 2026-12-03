/**
 * 本地 Daemon 安全守卫、可信启动握手与统一响应信封契约
 * 规则：
 * 1. Origin 存在时必须经 URL 解析后精确匹配 allowedOrigins（scheme + host + port），禁止前缀模糊匹配；
 * 2. 无 Origin 的原生/CLI 请求仅在 Host 精确匹配 allowedHosts 且携带有效 bootToken 时放行；
 * 3. 命中 allowedOrigins 的 OPTIONS 预检请求返回 204（不要求携带 bootToken），其余所有 /api/* 请求强制校验 bootToken；
 * 4. GET /health 作为只读存活探针不要求鉴权，但严禁返回路径、会话或配置等敏感信息；
 * 5. bootToken 严禁出现在 URL Query（含 SSE URL）与日志中。
 */

export interface DaemonSecurityConfig {
  host: "127.0.0.1";
  port: number;
  /** 每次 Daemon 启动由宿主通过环境变量注入或随机生成的令牌，请求须通过 Authorization: Bearer 或 X-Porta-Token 携带 */
  bootToken: string;
  /** 允许的精确 Origin 列表（如 ["app://porta", "http://127.0.0.1:18790", "http://127.0.0.1:5173"]） */
  allowedOrigins: string[];
  /** 允许的精确 Host 头列表（如 ["127.0.0.1:18790", "localhost:18790"]），拦截 DNS Rebinding */
  allowedHosts: string[];
  /** 可选：Daemon 写入本机用户目录的运行时握手文件路径（仅当前系统用户可读），供本机 CLI / 宿主发现端口与令牌 */
  runtimeHandshakeFile?: string;
}

export interface DaemonRuntimeHandshake {
  pid: number;
  host: "127.0.0.1";
  port: number;
  bootToken: string;
  version: string;
  startedAt: string;
}

export interface HealthStatusPayload {
  status: "ok";
  version: string;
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
