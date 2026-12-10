import {
  appendFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  statSync,
  truncateSync,
  unlinkSync,
} from 'node:fs';
import path from 'node:path';

export interface RollingLoggerOptions {
  maxBytes?: number;
  maxFiles?: number;
}

export interface RollingLogger {
  readonly filePath: string;
  write(level: 'INFO' | 'WARN' | 'ERROR', message: string): void;
  close(): void;
}

/**
 * 对单行或多行日志文本执行凭据与代理口令脱敏，防止落盘泄露密钥。
 */
export function redactLogLine(text: string): string {
  return String(text)
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^:@/\s]+)(?::([^@/\s]+))?@/gi, '$1***@')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***')
    .replace(/\b(Basic\s+)[A-Za-z0-9+/=]{6,}/gi, '$1***')
    .replace(/\b(HLHAYA_PORTA_[A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASS)[A-Z0-9_]*\s*=\s*)(?:['"]?)[^\s"'`]+(?:['"]?)/g, '$1***')
    .replace(/([?&](?:api_?key|key|token|access_token)=)[^&\s"'`]+/gi, '$1***')
    .replace(
      /\b(porta-gw-[A-Za-z0-9_.-]+|sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{16,})/g,
      '***',
    )
    .replace(
      /\b(x-api-key|x-goog-api-key|api-key|x-porta-token|proxy-authorization|authorization)(\s*[:=]\s*)(?:(?:Basic|Bearer|Digest)\s+)?(\S+)/gi,
      '$1$2***',
    );
}

/**
 * 创建容量限额滚动日志写入器（默认单文件 2 MiB、保留 3 个滚动世代）。
 */
export function createRollingLogger(filePath: string, opts: RollingLoggerOptions = {}): RollingLogger {
  const maxBytes = Math.max(1024, opts.maxBytes ?? 2 * 1024 * 1024);
  const maxFiles = Math.max(1, Math.min(10, opts.maxFiles ?? 3));
  let closed = false;
  mkdirSync(path.dirname(filePath), { recursive: true });

  const rotateIfNeeded = (nextBytes: number) => {
    try {
      if (!existsSync(filePath)) return;
      const st = statSync(filePath);
      if (st.size + nextBytes <= maxBytes) return;
      if (maxFiles <= 1) {
        unlinkSync(filePath);
        return;
      }
      const oldest = `${filePath}.${maxFiles - 1}`;
      if (existsSync(oldest)) unlinkSync(oldest);
      for (let i = maxFiles - 2; i >= 1; i--) {
        const src = `${filePath}.${i}`;
        const dst = `${filePath}.${i + 1}`;
        if (existsSync(src)) renameSync(src, dst);
      }
      renameSync(filePath, `${filePath}.1`);
    } catch {
      // Windows 锁冲突（如杀毒或并发读尾）且体积超出 2 倍上限时尝试截零，防止无限膨胀
      try {
        if (existsSync(filePath) && statSync(filePath).size > maxBytes * 2) {
          truncateSync(filePath, 0);
        }
      } catch {
        // 日志轮转异常绝不阻塞宿主主链路
      }
    }
  };

  return {
    filePath,
    write(level, message) {
      if (closed) return;
      const safe = redactLogLine(message).replace(/[\r\n]+/g, ' ').trim();
      if (!safe) return;
      const line = `[${new Date().toISOString()}] [${level}] ${safe}\n`;
      rotateIfNeeded(Buffer.byteLength(line, 'utf8'));
      try {
        appendFileSync(filePath, line, 'utf8');
      } catch {
        // 忽略偶发磁盘写失败
      }
    },
    close() {
      closed = true;
    },
  };
}

/**
 * 滑动时间窗重启预算追踪器（默认 60s 最多自动自愈重启 3 次）。
 */
export class CoreRestartBudget {
  private timestamps: number[] = [];
  constructor(
    private readonly maxRestarts = 3,
    private readonly windowMs = 60_000,
  ) {}

  private prune(now: number) {
    const cutoff = now - this.windowMs;
    this.timestamps = this.timestamps.filter((ts) => ts >= cutoff);
  }

  canRestart(now = Date.now()): boolean {
    this.prune(now);
    return this.timestamps.length < this.maxRestarts;
  }

  record(now = Date.now()): { allowed: boolean; recentCount: number } {
    this.prune(now);
    if (this.timestamps.length >= this.maxRestarts) {
      return { allowed: false, recentCount: this.timestamps.length };
    }
    this.timestamps.push(now);
    return { allowed: true, recentCount: this.timestamps.length };
  }
}
