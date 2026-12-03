/**
 * 外部会话导入与复盘导出脱敏器：
 * 拦截常见 API Key、Bearer 令牌、GitHub PAT 与本机启动令牌，防止外部 CLI 日志带入明文凭据。
 */

interface RedactionRule {
  label: string;
  pattern: RegExp;
  replace: string;
}

const sensitiveKey = /^(?:proxy-authorization|authorization|x-api-key|api-key|x-goog-api-key|x-porta-token|set-cookie|cookie|boot[_-]?token|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|secret)$/i;
const RULES: RedactionRule[] = [
  {
    label: "credential-field",
    pattern: /((?<![\w-])(?:boot[_-]?token|api_?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|secret)["']?[ \t]*[:=][ \t]*)(?:"(?:\\.|[^"\\\r\n])*(?:"|$)|'(?:\\.|[^'\\\r\n])*(?:'|$)|[^\r\n,;}\]]+)/gim,
    replace: "$1[REDACTED:SECRET]",
  },
  {
    label: "gateway-token",
    pattern: /\bporta-gw-[A-Za-z0-9_.-]+/gi,
    replace: "[REDACTED:PORTA_SECRET]",
  },
  {
    label: "header",
    // A text log can include quoted Digest parameters or a partial object after a header.
    // Structured payloads are handled separately, preserving their other fields.
    pattern: /\b((?:proxy-authorization|authorization|x-api-key|api-key|x-goog-api-key|x-porta-token|set-cookie|cookie)["']?[ \t]*[:=][ \t]*)[^\r\n]+/gi,
    replace: "$1[REDACTED:HEADER]",
  },
  {
    label: "porta-env-cred",
    pattern: /\b(HLHAYA_PORTA_(?:CREDENTIAL|TOKEN)[A-Z0-9_]*\s*=\s*)[^\s"'`]+/g,
    replace: "$1[REDACTED:PORTA_SECRET]",
  },
  {
    label: "anthropic-key",
    pattern: /\bsk-ant-[A-Za-z0-9_-]{12,}\b/g,
    replace: "[REDACTED:ANTHROPIC_KEY]",
  },
  {
    label: "openai-key",
    pattern: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g,
    replace: "[REDACTED:API_KEY]",
  },
  {
    label: "google-key",
    pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/g,
    replace: "[REDACTED:GOOGLE_KEY]",
  },
  {
    label: "github-pat",
    pattern: /\b(?:ghp_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{24,})\b/g,
    replace: "[REDACTED:GITHUB_TOKEN]",
  },
];

export interface RedactResult {
  text: string;
  redactionCount: number;
}

export function redactSecrets(input: string): RedactResult {
  const start = input.trimStart()[0];
  if (start === "{" || start === "[") {
    let parsed: unknown;
    try { parsed = JSON.parse(input); } catch { /* Logs can contain partial JSON. */ }
    if (parsed !== undefined) {
      const safe = redactUnknown(parsed);
      return { text: safe.redactionCount ? JSON.stringify(safe.value) : input, redactionCount: safe.redactionCount };
    }
  }
  let text = input;
  let redactionCount = 0;
  for (const rule of RULES) {
    text = text.replace(rule.pattern, (match) => {
      redactionCount++;
      return match.replace(rule.pattern, rule.replace);
    });
  }
  return { text, redactionCount };
}

export function redactUnknown(value: unknown): { value: unknown; redactionCount: number } {
  if (typeof value === "string") {
    const res = redactSecrets(value);
    return { value: res.text, redactionCount: res.redactionCount };
  }
  if (Array.isArray(value)) {
    let total = 0;
    const out = value.map((item) => {
      const r = redactUnknown(item);
      total += r.redactionCount;
      return r.value;
    });
    return { value: out, redactionCount: total };
  }
  if (value && typeof value === "object") {
    let total = 0;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (sensitiveKey.test(k)) {
        total++;
        out[k] = "[REDACTED:HEADER]";
      } else {
        const r = redactUnknown(v);
        total += r.redactionCount;
        out[k] = r.value;
      }
    }
    return { value: out, redactionCount: total };
  }
  return { value, redactionCount: 0 };
}
