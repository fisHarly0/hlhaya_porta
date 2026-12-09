import { describePortaError, type PortaErrorInfo } from "@hlhaya-porta/contracts";

export function presentPortaError(err: unknown): PortaErrorInfo {
  return describePortaError(err);
}

export function formatPortaErrorMessage(err: unknown): string {
  const info = describePortaError(err);
  return `${info.title}（${info.code}）：${info.detail} 建议：${info.actionHint}`;
}
