import { BadGatewayException } from '@nestjs/common';

/** Errors that mean "nothing answers at that address", as opposed to a BMC that answered with an error. */
export const UNREACHABLE = /ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|connection timed out|connect timeout|could not reach|DC agent .*offline|DC agent disconnected/i;

/** Thrown at once while a BMC is known to be unreachable, instead of waiting for another timeout. */
export class BmcUnreachableError extends BadGatewayException {}

interface State {
  failures: number;
  openUntil: number;
  lastError: string;
  lastFailure: number;
}

/**
 * Circuit breaker per BMC endpoint. After `threshold` unreachable errors in a row the endpoint is skipped for
 * `openMs`, so pages answer in milliseconds with the last error instead of hanging for 8–45 s per request.
 * When the pause ends one request is let through; success closes the breaker, another failure re-opens it.
 */
export class BmcBreaker {
  private readonly state = new Map<string, State>();

  constructor(
    private readonly threshold = 2,
    private readonly openMs = 120_000,
    private readonly now: () => number = Date.now,
  ) {}

  assertClosed(key: string, label: string) {
    const s = this.state.get(key);
    if (!s || s.failures < this.threshold) return;
    const wait = s.openUntil - this.now();
    if (wait <= 0) return; // pause over: let one request try
    throw new BmcUnreachableError(`${label} is not reachable: ${s.lastError}. IronWatch tries it again in ${Math.ceil(wait / 1000)} s.`);
  }

  success(key: string) {
    this.state.delete(key);
  }

  /** Records an error; only "nothing answers" errors count towards opening the breaker. */
  failure(key: string, message: string) {
    if (!UNREACHABLE.test(message)) return;
    const s = this.state.get(key) ?? { failures: 0, openUntil: 0, lastError: '', lastFailure: 0 };
    s.failures++;
    s.lastError = message.replace(/^.*?DC agent/, 'DC agent').slice(0, 200);
    s.lastFailure = this.now();
    if (s.failures >= this.threshold) s.openUntil = this.now() + this.openMs;
    this.state.set(key, s);
  }

  isOpen(key: string) {
    const s = this.state.get(key);
    return !!s && s.failures >= this.threshold && s.openUntil > this.now();
  }
}
