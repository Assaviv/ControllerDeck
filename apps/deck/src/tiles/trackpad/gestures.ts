import type { InputMessage, TrackpadProps } from '@controllerdeck/protocol';

// The trackpad's gesture logic (05/05), kept apart from React so it can be tested with plain
// pointer coordinates and a fake clock/frame scheduler.
//
//   one finger drag  → move the pointer (with acceleration)
//   tap              → left click        two-finger tap  → right click
//   two-finger drag  → scroll            long-press      → drag lock: left button held down
//                                                          until the next tap
//
// Motion is added up and sent at most once per animation frame (the daemon applies the
// latest sum; no queue), and less often on a slow connection, so it never lags behind the
// finger. A button message first flushes pending motion, so a click lands
// where the pointer is.

/** Longest touch that still counts as a tap (ms). */
export const TAP_MS = 250;
/** Two-finger taps are a little slower to land and lift. */
export const TAP2_MS = 350;
/** Movement before a touch stops being a tap (px). */
export const SLOP = 8;
/** Hold this long without moving for drag lock (ms). */
export const LONG_PRESS_MS = 500;
/** Finger travel per wheel notch (px). */
export const SCROLL_PX = 30;
/** Phone CSS px are big next to a desktop screen: the base gain before sensitivity. */
export const BASE_GAIN = 1.5;

/**
 * Pointer gain for a finger moving at `speed` px/ms: linear when slow (precise), up to 3×
 * faster on a quick flick when `acceleration` is 1.
 */
export function gain(speed: number, p: Pick<TrackpadProps, 'sensitivity' | 'acceleration'>) {
  const boost = Math.min(2, Math.max(0, (speed - 0.25) * 0.8));
  return BASE_GAIN * p.sensitivity * (1 + p.acceleration * boost);
}

export interface GestureDeps {
  send: (msg: InputMessage) => void;
  /** Earlier messages are still on their way: keep adding up motion instead of sending it. */
  congested?: () => boolean;
  /** A light haptic tick (clicks, drag lock). */
  tick: () => void;
  /** Drag lock started (true) or ended (false). */
  onLock?: (locked: boolean) => void;
  raf?: (cb: () => void) => number;
  cancelRaf?: (id: number) => void;
  now?: () => number;
}

interface Finger {
  x: number;
  y: number;
  t: number;
  ox: number;
  oy: number;
}

export class TrackpadGestures {
  settings: TrackpadProps = { sensitivity: 1, acceleration: 1, naturalScroll: true };
  /** The left button is held down (drag lock) until the next tap. */
  dragLock = false;

  private fingers = new Map<number, Finger>();
  private start = 0;
  private maxFingers = 0;
  private moved = false;
  private longPress: ReturnType<typeof setTimeout> | undefined;
  private pending = { dx: 0, dy: 0, sx: 0, sy: 0 };
  private frame: number | null = null;
  private readonly raf: (cb: () => void) => number;
  private readonly cancelRaf: (id: number) => void;
  private readonly now: () => number;

  constructor(private readonly deps: GestureDeps) {
    this.raf = deps.raf ?? ((cb) => requestAnimationFrame(cb));
    this.cancelRaf = deps.cancelRaf ?? ((id) => cancelAnimationFrame(id));
    this.now = deps.now ?? (() => performance.now());
  }

  configure(settings: TrackpadProps): void {
    this.settings = settings;
  }

  down(id: number, x: number, y: number): void {
    const t = this.now();
    if (this.fingers.size === 0) {
      this.start = t;
      this.maxFingers = 0;
      this.moved = false;
    }
    this.fingers.set(id, { x, y, t, ox: x, oy: y });
    this.maxFingers = Math.max(this.maxFingers, this.fingers.size);
    clearTimeout(this.longPress);
    this.longPress = undefined;
    if (this.fingers.size === 1 && !this.dragLock) {
      this.longPress = setTimeout(() => this.onLongPress(), LONG_PRESS_MS);
    }
  }

  move(id: number, x: number, y: number): void {
    const f = this.fingers.get(id);
    if (!f) return;
    const t = this.now();
    const dx = x - f.x;
    const dy = y - f.y;
    const dt = Math.max(1, t - f.t);
    f.x = x;
    f.y = y;
    f.t = t;
    if (!this.moved && Math.hypot(x - f.ox, y - f.oy) > SLOP) {
      this.moved = true;
      clearTimeout(this.longPress);
      this.longPress = undefined;
    }
    if (!this.moved) return;
    if (this.maxFingers === 1) {
      const g = gain(Math.hypot(dx, dy) / dt, this.settings);
      this.pending.dx += dx * g;
      this.pending.dy += dy * g;
    } else if (this.fingers.size >= 2) {
      // The fingers' average movement; content follows them with natural scrolling.
      const sign = this.settings.naturalScroll ? -1 : 1;
      const share = sign / (this.fingers.size * SCROLL_PX);
      this.pending.sx += dx * share;
      this.pending.sy += dy * share;
    } else {
      return; // one finger left after a two-finger gesture: nothing until all lift
    }
    this.schedule();
  }

  up(id: number): void {
    if (!this.fingers.delete(id) || this.fingers.size > 0) return;
    clearTimeout(this.longPress);
    this.longPress = undefined;
    const held = this.now() - this.start;
    if (this.moved) return;
    if (this.maxFingers === 1 && held < TAP_MS) {
      if (this.dragLock) this.release();
      else this.button('left', 'click');
    } else if (this.maxFingers === 2 && held < TAP2_MS) {
      this.button('right', 'click');
    }
  }

  /** The browser took the pointer (pointercancel): forget it, no tap. */
  cancel(id: number): void {
    if (!this.fingers.delete(id) || this.fingers.size > 0) return;
    clearTimeout(this.longPress);
    this.longPress = undefined;
    this.moved = true;
  }

  /** Stops everything: unmount, edit mode, offline. A held button is let go. */
  reset(): void {
    clearTimeout(this.longPress);
    this.longPress = undefined;
    this.fingers.clear();
    if (this.frame !== null) this.cancelRaf(this.frame);
    this.frame = null;
    this.pending = { dx: 0, dy: 0, sx: 0, sy: 0 };
    if (this.dragLock) this.release();
  }

  /** Sends the motion added up since the last frame. */
  flush(): void {
    if (this.frame !== null) this.cancelRaf(this.frame);
    this.frame = null;
    const { dx, dy, sx, sy } = this.pending;
    this.pending = { dx: 0, dy: 0, sx: 0, sy: 0 };
    if (dx || dy) this.deps.send({ type: 'input.pointer', dx: round(dx), dy: round(dy) });
    if (sx || sy) this.deps.send({ type: 'input.scroll', dx: round(sx), dy: round(sy) });
  }

  private schedule(): void {
    if (this.frame !== null) return;
    this.frame = this.raf(() => {
      this.frame = null;
      if (this.deps.congested?.()) this.schedule();
      else this.flush();
    });
  }

  private onLongPress(): void {
    this.longPress = undefined;
    if (this.fingers.size !== 1 || this.moved || this.maxFingers !== 1) return;
    this.dragLock = true;
    this.button('left', 'down');
    this.deps.onLock?.(true);
  }

  private release(): void {
    this.dragLock = false;
    this.button('left', 'up');
    this.deps.onLock?.(false);
  }

  private button(button: 'left' | 'right', state: 'down' | 'up' | 'click'): void {
    this.flush();
    this.deps.send({ type: 'input.button', button, state });
    this.deps.tick();
  }
}

/** Two decimals is plenty and keeps frames short. The PC refuses more than ±10,000. */
const round = (v: number) => Math.max(-10_000, Math.min(10_000, Math.round(v * 100) / 100));
