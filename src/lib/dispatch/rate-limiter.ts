export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * Hands out evenly spaced send slots, shared by every worker. Spacing rather
 * than a burst bucket matters here: Resend counts per second, so two workers
 * firing at the same instant can spend the whole allowance at once.
 */
export class RateLimiter {
  private nextSlot = 0;
  private readonly spacingMs: number;

  constructor(delayMs: number, private readonly clock: Clock = systemClock) {
    this.spacingMs = delayMs;
  }

  async acquire() {
    const now = this.clock.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + this.spacingMs;
    if (slot > now) await this.clock.sleep(slot - now);
  }

  /** Called on a 429 so every worker backs off, not only the one that was told to. */
  holdFor(ms: number) {
    this.nextSlot = Math.max(this.nextSlot, this.clock.now() + ms);
  }
}
