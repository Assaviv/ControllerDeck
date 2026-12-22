import { SCROLL_CENTRE, SCROLL_KEEPALIVE_MS } from '@controllerdeck/protocol';

// The scroll target (05/04) is a spring-back control: how far the slider is pulled from the
// centre sets a scroll speed, and wheel events go out at that speed until it is let go
// (the deck sends 0.5 on release) or the phone disconnects.

/** Pulls closer than this to the centre don't scroll (a resting finger wobbles). */
export const DEAD_ZONE = 0.08;
/** Wheel clicks per second at the very end of the travel. */
export const MAX_RATE = 25;
const MIN_RATE = 2;
/** How often the driver emits wheel events (ms). */
export const STEP_MS = 50;
/**
 * Stop when no update arrived for this long. The deck re-sends the held value every
 * `SCROLL_KEEPALIVE_MS`, so a phone that drops off the Wi-Fi without closing its socket
 * can't leave the PC scrolling.
 */
export const IDLE_MS = 3 * SCROLL_KEEPALIVE_MS;

/** Signed wheel clicks per second for a slider value (positive = up / right). */
export function scrollRate(value: number): number {
  const d = (value - SCROLL_CENTRE) * 2;
  const a = Math.abs(d);
  if (a < DEAD_ZONE) return 0;
  const t = Math.min(1, (a - DEAD_ZONE) / (1 - DEAD_ZONE));
  // Squared: fine control near the centre, fast at the ends.
  return Math.sign(d) * (MIN_RATE + (MAX_RATE - MIN_RATE) * t * t);
}

export type Axis = 'vertical' | 'horizontal';

/** `ydotool mousemove --wheel` args for `n` clicks (vertical: y, horizontal: x). */
export function wheelArgs(axis: Axis, n: number): string[] {
  const [x, y] = axis === 'vertical' ? [0, n] : [n, 0];
  return ['mousemove', '--wheel', '-x', String(x), '-y', String(y)];
}

export interface ScrollDeps {
  /** Sends `n` wheel clicks on `axis`. */
  wheel: (axis: Axis, n: number) => Promise<void>;
  onError: (err: unknown) => void;
  stepMs?: number;
  idleMs?: number;
  now?: () => number;
}

/**
 * One scroll slider's driver. `update` sets the speed (and starts or stops the timer);
 * clicks accumulate between steps, and a step never starts while the last `wheel` call is
 * still running (the rest waits for the next step: no pile-up).
 */
export class ScrollDriver {
  private rate = 0;
  private axis: Axis = 'vertical';
  private acc = 0;
  private timer?: NodeJS.Timeout;
  private busy = false;
  private lastUpdate = 0;

  constructor(private readonly deps: ScrollDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  update(value: number, axis: Axis): void {
    this.lastUpdate = this.now();
    this.rate = scrollRate(value);
    this.axis = axis;
    if (this.rate === 0) return this.stop();
    if (!this.timer) this.timer = setInterval(() => this.step(), this.deps.stepMs ?? STEP_MS);
  }

  get running(): boolean {
    return this.timer !== undefined;
  }

  stop(): void {
    this.rate = 0;
    this.acc = 0;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private step(): void {
    if (this.now() - this.lastUpdate > (this.deps.idleMs ?? IDLE_MS)) return this.stop();
    this.acc += (this.rate * (this.deps.stepMs ?? STEP_MS)) / 1000;
    const n = Math.trunc(this.acc);
    if (n === 0 || this.busy) return;
    this.acc -= n;
    this.busy = true;
    this.deps
      .wheel(this.axis, n)
      .catch((err: unknown) => {
        this.stop();
        this.deps.onError(err);
      })
      .finally(() => (this.busy = false));
  }
}
