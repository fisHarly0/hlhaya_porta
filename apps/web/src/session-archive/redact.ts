/**
 * 外部会话导入与复盘导出脱敏器：
 * 拦截常见 API Key、Bearer 令牌、GitHub PAT 与本机启动令牌，防止外部 CLI 日志带入明文凭据。
 */

interface RedactionRule {
  label: string;
  pattern: RegExp;
  replace: string;
}

const RULES: RedactionRule[] = [
  {
    label: "authorization",
    pattern: /\b(Authorization\s*:\s*Bearer\s+)[^\s"'`]+/gi,
    replace: "$1[REDACTED:BEARER]",
  },
  {
    label: "porta-token",
    pattern: /\b(X-Porta-Token\s*:\s*)[^\s"'`]+/gi,
    replace: "$1[REDACTED:PORTA_TOKEN]",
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
      if (/^(authorization|x-api-key|api-key|x-goog-api-key|x-porta-token)$/i.test(k)) {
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
