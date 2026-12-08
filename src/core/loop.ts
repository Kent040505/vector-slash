// src/core/loop.ts
export type FixedUpdateFn = (simDt: number, realDt: number) => void;
export type VisualUpdateFn = (realDt: number) => void;
export type RenderFn = () => void;

export class DualClockLoop {
  private readonly fixedDt = 1 / 60;
  private accumulator = 0;
  private lastTimestamp = 0;
  private rafId = 0;

  private hitStopRemaining = 0;
  public timeScale = 1.0;

  private readonly onFixedUpdate: FixedUpdateFn;
  private readonly onVisualUpdate: VisualUpdateFn;
  private readonly onRender: RenderFn;

  constructor(
    onFixedUpdate: FixedUpdateFn,
    onVisualUpdate: VisualUpdateFn,
    onRender: RenderFn
  ) {
    this.onFixedUpdate = onFixedUpdate;
    this.onVisualUpdate = onVisualUpdate;
    this.onRender = onRender;
  }

  public start(): void {
    this.lastTimestamp = performance.now();
    const tick = (now: number) => {
      const realDt = Math.min((now - this.lastTimestamp) / 1000, 0.1);
      this.lastTimestamp = now;

      this.onVisualUpdate(realDt);

      if (this.hitStopRemaining > 0) {
        this.hitStopRemaining = Math.max(0, this.hitStopRemaining - realDt);
      } else {
        this.accumulator += realDt;
        while (this.accumulator >= this.fixedDt) {
          const simDt = this.fixedDt * this.timeScale;
          this.onFixedUpdate(simDt, this.fixedDt);
          this.accumulator -= this.fixedDt;
        }
      }

      this.onRender();
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  public stop(): void {
    cancelAnimationFrame(this.rafId);
  }

  public triggerHitStop(seconds: number): void {
    this.hitStopRemaining = Math.max(this.hitStopRemaining, seconds);
  }
}