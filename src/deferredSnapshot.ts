/** Keeps the latest immutable editor snapshot until serialization is needed. */
export class DeferredSnapshot<T> {
  private pending: T | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private readonly delay: number,
    private readonly serialize: (snapshot: T) => string,
    private readonly onValue: (value: string) => void,
    private readonly onError: (error: unknown) => void,
  ) {}

  schedule(snapshot: T): void {
    this.pending = snapshot;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.delay);
  }

  hasPending(): boolean {
    return this.pending !== undefined;
  }

  flush(): boolean {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.pending === undefined) return true;
    let value: string;
    try {
      value = this.serialize(this.pending);
    } catch (error) {
      this.onError(error);
      return false;
    }
    this.pending = undefined;
    this.onValue(value);
    return true;
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
  }
}
