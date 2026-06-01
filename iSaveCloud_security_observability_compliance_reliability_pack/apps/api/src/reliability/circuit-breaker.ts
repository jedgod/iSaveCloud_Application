export class CircuitBreaker<TArgs extends unknown[], TResult> {
  private failures = 0;
  private openedUntil = 0;
  constructor(private readonly fn: (...args: TArgs) => Promise<TResult>, private readonly options = { failureThreshold: 5, resetMs: 30000 }) {}
  async exec(...args: TArgs): Promise<TResult> {
    if (Date.now() < this.openedUntil) throw new Error('Circuit open');
    try {
      const result = await this.fn(...args);
      this.failures = 0;
      return result;
    } catch (err) {
      this.failures += 1;
      if (this.failures >= this.options.failureThreshold) this.openedUntil = Date.now() + this.options.resetMs;
      throw err;
    }
  }
}
