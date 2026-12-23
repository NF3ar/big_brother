export class Scheduler {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private again = false;
  private disposed = false;

  constructor(private readonly task: () => Promise<void>, private readonly delayMs: number) {}

  request(delayMs = this.delayMs): void {
    if (this.disposed) return;
    if (this.running) this.again = true;
    else this.timer ??= setTimeout(() => void this.run(), delayMs);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
  }

  private async run(): Promise<void> {
    this.timer = undefined;
    this.running = true;
    try {
      await this.task();
    } finally {
      this.running = false;
      if (this.again) {
        this.again = false;
        this.request();
      }
    }
  }
}
