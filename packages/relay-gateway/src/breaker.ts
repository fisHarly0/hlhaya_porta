import type { ChannelHealthState, CircuitBreakerPolicy } from '@hlhaya-porta/contracts';

export class Breaker {
  private failures = 0;
  private openUntil = 0;
  private probing = 0;
  private generation = 0;
  constructor(private policy: CircuitBreakerPolicy) {}
  state(): ChannelHealthState {
    if (this.openUntil) return Date.now() < this.openUntil ? 'open' : 'half_open';
    return this.failures ? 'degraded' : 'healthy';
  }
  admit() {
    const state = this.state();
    if (state === 'open' || (state === 'half_open' && this.probing >= this.policy.halfOpenMaxCalls)) return;
    const half = state === 'half_open',
      generation = this.generation;
    if (half) this.probing++;
    return (outcome: 'ok' | 'fault' | 'neutral') => {
      // 旧代探测完成不得覆盖新一轮熔断状态。
      if (generation !== this.generation) return;
      if (half) this.probing--;
      if (outcome === 'neutral') return;
      if (outcome === 'ok') {
        this.failures = 0;
        this.openUntil = 0;
        if (half) {
          this.generation++;
          this.probing = 0;
        }
      } else if (++this.failures >= this.policy.failureThreshold || half) {
        this.openUntil = Date.now() + this.policy.cooldownMs;
        this.generation++;
        this.probing = 0;
      }
    };
  }
}
