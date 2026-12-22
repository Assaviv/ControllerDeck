import type { FastifyBaseLogger } from 'fastify';
import type { InputMessage, MouseButton } from '@controllerdeck/protocol';
import { send } from '../ws/send.js';
import type { Part, Pointer } from '../platform/platform.js';
import type { DeckSocket } from '../ws/socket.js';

/** Largest move per message and per flush (px), as the spec says. */
export const MAX_POINTER = 200;
/** Largest scroll per message and per flush (wheel notches). */
export const MAX_SCROLL = 10;
/** Motion is applied at most this often (ms): about two flushes per 60 Hz frame. */
export const FLUSH_MS = 8;
/** Gap between a click's press and release (ms); ydotool's own default is 25. */
export const CLICK_GAP_MS = 15;
/** After this long without motion, sub-pixel / sub-notch leftovers are dropped (ms). */
const IDLE_RESET_MS = 250;
/** At most one `input_unavailable` error per socket per this long (ms). */
const ERROR_EVERY_MS = 5000;

const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));

export interface InputServiceOptions {
  /** Read for every event: the pointer can come and go. */
  pointer: () => Part<Pointer>;
  /** Types into the focused window, like `keys.type`. */
  typeText: (text: string) => Promise<void>;
  log: Pick<FastifyBaseLogger, 'warn'>;
  flushMs?: number;
  clickGapMs?: number;
  now?: () => number;
}

/**
 * The PC side of the trackpad and keyboard tiles (05/05). Every authenticated socket drives
 * the same pointer. Motion is added up and applied every `flushMs` at most: whatever arrived
 * since the last flush, clamped, goes out as one move. There is no queue, so a stalled
 * connection that delivers many frames at once moves the pointer at most `MAX_POINTER` px.
 * Buttons go out at once (after any pending motion, so a click lands where the pointer is).
 * A button a socket is holding (drag lock) is released when that socket closes.
 */
export class InputService {
  private dx = 0;
  private dy = 0;
  private sx = 0;
  private sy = 0;
  private timer: NodeJS.Timeout | undefined;
  private lastFlush = -Infinity;
  private lastMotion = -Infinity;
  /** A click's release, waiting out `clickGapMs`. */
  private clickUp: { button: MouseButton; timer: NodeJS.Timeout } | null = null;
  private held = new Map<DeckSocket, Set<MouseButton>>();
  private typing: Promise<void> = Promise.resolve();
  private lastError = new WeakMap<DeckSocket, number>();
  private lastSocket: DeckSocket | null = null;
  private readonly now: () => number;

  constructor(private readonly opts: InputServiceOptions) {
    this.now = opts.now ?? Date.now;
  }

  handle(msg: InputMessage, socket: DeckSocket): void {
    this.lastSocket = socket;
    switch (msg.type) {
      case 'input.pointer':
        this.motion();
        this.dx = clamp(this.dx + clamp(msg.dx, MAX_POINTER), MAX_POINTER);
        this.dy = clamp(this.dy + clamp(msg.dy, MAX_POINTER), MAX_POINTER);
        return this.schedule();
      case 'input.scroll':
        this.motion();
        this.sx = clamp(this.sx + clamp(msg.dx, MAX_SCROLL), MAX_SCROLL);
        this.sy = clamp(this.sy + clamp(msg.dy, MAX_SCROLL), MAX_SCROLL);
        return this.schedule();
      case 'input.button':
        this.flush();
        return this.button(socket, msg.button, msg.state);
      case 'input.text': {
        this.flush();
        const text = msg.text;
        // One at a time, in order: two texts must not interleave their keystrokes.
        this.typing = this.typing
          .then(() => this.opts.typeText(text))
          .catch((err: unknown) => {
            const message = err instanceof Error ? err.message.slice(0, 200) : 'failed';
            send(socket, { type: 'error', code: 'input_failed', message });
          });
        return;
      }
    }
  }

  /** The socket closed: let go of any button it was holding. */
  drop(socket: DeckSocket): void {
    const held = this.held.get(socket);
    this.held.delete(socket);
    if (this.lastSocket === socket) this.lastSocket = null;
    if (!held?.size) return;
    this.flush();
    this.finishClick();
    for (const b of held) this.press(b, false);
  }

  /** The pointer could not be reached: tell the phone that is using it (throttled). */
  reportUnavailable(reason: string): boolean {
    const s = this.lastSocket;
    if (!s) return false;
    const t = this.now();
    if (t - (this.lastError.get(s) ?? -Infinity) < ERROR_EVERY_MS) return false;
    this.lastError.set(s, t);
    send(s, { type: 'error', code: 'input_unavailable', message: reason });
    return true;
  }

  close(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.finishClick();
    for (const s of [...this.held.keys()]) this.drop(s);
  }

  private motion(): void {
    const t = this.now();
    if (t - this.lastMotion > IDLE_RESET_MS) this.dx = this.dy = this.sx = this.sy = 0;
    this.lastMotion = t;
  }

  private schedule(): void {
    if (this.timer) return;
    const wait = this.lastFlush + (this.opts.flushMs ?? FLUSH_MS) - this.now();
    if (wait <= 0) return this.flush();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.flush();
    }, wait);
  }

  /** Sends the whole pixels / notches added up so far; fractions carry to the next flush. */
  private flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const mx = Math.trunc(this.dx);
    const my = Math.trunc(this.dy);
    const wx = Math.trunc(this.sx);
    const wy = Math.trunc(this.sy);
    this.dx -= mx;
    this.dy -= my;
    this.sx -= wx;
    this.sy -= wy;
    if (!mx && !my && !wx && !wy) return;
    this.lastFlush = this.now();
    const pointer = this.pointer();
    if (mx || my) pointer?.move(mx, my);
    if (wx || wy) pointer?.scroll(wx, wy);
  }

  /** Undefined while it is missing; the phone is told why. */
  private pointer(): Pointer | undefined {
    const p = this.opts.pointer();
    if (p.ok) return p.api;
    if (this.reportUnavailable(p.reason))
      this.opts.log.warn({ reason: p.reason }, 'input: dropping pointer events');
    return undefined;
  }

  private press(button: MouseButton, down: boolean): void {
    this.pointer()?.button(button, down);
  }

  private button(socket: DeckSocket, button: MouseButton, state: 'down' | 'up' | 'click'): void {
    this.finishClick();
    let held = this.held.get(socket);
    if (state === 'down') {
      if (!held) this.held.set(socket, (held = new Set()));
      held.add(button);
      return this.press(button, true);
    }
    if (state === 'up') {
      held?.delete(button);
      return this.press(button, false);
    }
    this.press(button, true);
    const timer = setTimeout(() => this.finishClick(), this.opts.clickGapMs ?? CLICK_GAP_MS);
    this.clickUp = { button, timer };
  }

  /** Sends a pending click release now (before any other button event). */
  private finishClick(): void {
    const c = this.clickUp;
    if (!c) return;
    this.clickUp = null;
    clearTimeout(c.timer);
    this.press(c.button, false);
  }
}
