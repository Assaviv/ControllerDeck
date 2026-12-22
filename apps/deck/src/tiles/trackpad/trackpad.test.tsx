// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { InputMessage, Page, ServerMessage, Tile } from '@controllerdeck/protocol';

const sent: InputMessage[] = [];
let deliver: (m: ServerMessage) => void = () => {};
vi.mock('../../net/socket', () => ({
  socket: {
    invokeTile: vi.fn(),
    send: (m: InputMessage) => (sent.push(m), true),
    onMessage: (fn: (m: ServerMessage) => void) => ((deliver = fn), () => {}),
  },
}));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));
let editing = false;
vi.mock('../../state/config', () => ({ isEditing: () => editing }));
const tap = vi.fn();
vi.mock('../../device/haptics', () => ({ tap, error: vi.fn() }));

const { TrackpadGestures, LONG_PRESS_MS, SCROLL_PX, gain } = await import('./gestures');
const { Grid } = await import('../../ui/Grid');
const { PageDeck } = await import('../../ui/PageDeck');

/** A gesture engine with a hand-cranked clock and animation frame. */
function rig(settings = { sensitivity: 1, acceleration: 0, naturalScroll: true }) {
  const out: InputMessage[] = [];
  let frame: (() => void) | null = null;
  let t = 0;
  const g = new TrackpadGestures({
    send: (m) => out.push(m),
    tick: tap,
    raf: (cb) => ((frame = cb), 1),
    cancelRaf: () => (frame = null),
    now: () => t,
  });
  g.settings = settings;
  return {
    g,
    out,
    advance: (ms: number) => {
      t += ms;
      vi.advanceTimersByTime(ms);
    },
    /** Runs the pending animation frame, if any. */
    paint: () => {
      const f = frame;
      frame = null;
      f?.();
    },
    hasFrame: () => frame !== null,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  tap.mockClear();
  sent.length = 0;
  editing = false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('TrackpadGestures', () => {
  it('tap = left click with a haptic tick; nothing moves', () => {
    const r = rig();
    r.g.down(1, 100, 100);
    r.g.move(1, 103, 102); // within the slop
    r.advance(80);
    r.g.up(1);
    expect(r.out).toEqual([{ type: 'input.button', button: 'left', state: 'click' }]);
    expect(tap).toHaveBeenCalledTimes(1);
  });

  it('two-finger tap = right click', () => {
    const r = rig();
    r.g.down(1, 100, 100);
    r.g.down(2, 140, 100);
    r.advance(120);
    r.g.up(2);
    r.g.up(1);
    expect(r.out).toEqual([{ type: 'input.button', button: 'right', state: 'click' }]);
  });

  it('a slow touch or a drag is not a tap', () => {
    const r = rig();
    r.g.down(1, 0, 0);
    r.advance(300);
    r.g.up(1);
    r.g.down(1, 0, 0);
    r.g.move(1, 30, 0);
    r.g.up(1);
    expect(r.out.filter((m) => m.type === 'input.button')).toEqual([]);
  });

  it('coalesces moves into one message per animation frame', () => {
    const r = rig();
    r.g.down(1, 0, 0);
    r.advance(16);
    r.g.move(1, 10, 0); // past the slop: this move and every one after it count
    r.advance(4);
    r.g.move(1, 14, 2);
    r.advance(4);
    r.g.move(1, 18, 4);
    expect(r.out).toEqual([]); // nothing until the frame
    expect(r.hasFrame()).toBe(true);
    r.paint();
    // Base gain 1.5 with acceleration off: (10+4+4, 0+2+2) px of finger → (27, 6).
    expect(r.out).toEqual([{ type: 'input.pointer', dx: 27, dy: 6 }]);
    r.paint(); // no new motion, no message
    expect(r.out).toHaveLength(1);
  });

  it('slow connection: motion adds up until it is free; a button goes out after it, at once', () => {
    const r = rig();
    let congested = true;
    r.g['deps'].congested = () => congested;
    r.g.down(1, 0, 0);
    r.g.move(1, 10, 0);
    r.paint();
    r.g.move(1, 20, 0);
    r.paint();
    expect(r.out).toEqual([]);
    congested = false;
    r.paint();
    expect(r.out).toEqual([{ type: 'input.pointer', dx: 30, dy: 0 }]);
    congested = true;
    r.g.move(1, 30, 0);
    r.paint();
    r.g.up(1);
    r.g.down(1, 30, 0);
    r.g.up(1);
    expect(r.out.slice(1)).toEqual([
      { type: 'input.pointer', dx: 15, dy: 0 },
      { type: 'input.button', button: 'left', state: 'click' },
    ]);
    expect(r.hasFrame()).toBe(false);
    // A long stall: never more than the PC accepts, or it would hang up.
    r.g.down(1, 0, 0);
    r.g.move(1, 9000, 0);
    r.g.flush();
    expect(r.out.at(-1)).toEqual({ type: 'input.pointer', dx: 10_000, dy: 0 });
  });

  it('acceleration: a quick flick goes further than a slow drag of the same distance', () => {
    const p = { sensitivity: 1, acceleration: 1 };
    expect(gain(0.1, p)).toBe(1.5); // slow: linear, precise
    expect(gain(3, p)).toBeGreaterThan(gain(1, p));
    expect(gain(100, p)).toBe(1.5 * 3); // capped at 3×
    expect(gain(100, { sensitivity: 2, acceleration: 0 })).toBe(3);
  });

  it('two-finger drag scrolls (natural: fingers up = scroll down), in wheel notches', () => {
    const r = rig();
    r.g.down(1, 100, 300);
    r.g.down(2, 160, 300);
    r.g.move(1, 100, 240);
    r.g.move(2, 160, 240);
    r.paint();
    expect(r.out).toEqual([{ type: 'input.scroll', dx: 0, dy: 60 / SCROLL_PX }]);
    r.g.up(1);
    r.g.up(2);
    expect(r.out).toHaveLength(1); // no right click after a scroll

    const t = rig({ sensitivity: 1, acceleration: 0, naturalScroll: false });
    t.g.down(1, 100, 300);
    t.g.down(2, 160, 300);
    t.g.move(1, 100, 240);
    t.g.move(2, 160, 240);
    t.paint();
    expect(t.out).toEqual([{ type: 'input.scroll', dx: 0, dy: -60 / SCROLL_PX }]);
  });

  it('long-press = drag lock: button down, drags move, the next tap lets go', () => {
    const r = rig();
    const onLock = vi.fn();
    const g = new TrackpadGestures({
      send: (m) => r.out.push(m),
      tick: tap,
      onLock,
      raf: () => 1,
      cancelRaf: () => {},
    });
    g.down(1, 50, 50);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(r.out).toEqual([{ type: 'input.button', button: 'left', state: 'down' }]);
    expect(onLock).toHaveBeenLastCalledWith(true);
    expect(tap).toHaveBeenCalledTimes(1);
    g.up(1); // lifting keeps holding
    g.down(1, 50, 50);
    g.move(1, 90, 50); // a drag while holding
    g.flush();
    g.up(1);
    expect(r.out.at(-1)).toMatchObject({ type: 'input.pointer' });
    expect(g.dragLock).toBe(true);
    g.down(1, 90, 50);
    g.up(1); // a tap
    expect(r.out.at(-1)).toEqual({ type: 'input.button', button: 'left', state: 'up' });
    expect(onLock).toHaveBeenLastCalledWith(false);
    expect(g.dragLock).toBe(false);
  });

  it('moving before the long-press fires cancels drag lock', () => {
    const r = rig();
    r.g.down(1, 0, 0);
    r.g.move(1, 20, 0);
    r.advance(LONG_PRESS_MS + 100);
    expect(r.out.some((m) => m.type === 'input.button')).toBe(false);
  });

  it('pending motion is sent before a click, so the click lands where the pointer is', () => {
    const r = rig();
    r.g.down(1, 0, 0);
    r.g.move(1, 20, 0);
    r.g.up(1);
    r.g.down(1, 20, 0);
    r.g.up(1);
    expect(r.out.map((m) => m.type)).toEqual(['input.pointer', 'input.button']);
  });

  it('reset() lets go of a held button and drops pending motion', () => {
    const r = rig();
    r.g.down(1, 0, 0);
    r.advance(LONG_PRESS_MS);
    r.g.move(1, 50, 0);
    r.g.reset();
    expect(r.out).toEqual([
      { type: 'input.button', button: 'left', state: 'down' },
      { type: 'input.button', button: 'left', state: 'up' },
    ]);
    r.paint();
    expect(r.out).toHaveLength(2);
  });
});

const pad = (extra: Partial<Tile> = {}): Tile => ({
  id: 'pad',
  type: 'trackpad',
  pos: { x: 0, y: 0, w: 2, h: 2 },
  props: { sensitivity: 1, acceleration: 0, naturalScroll: true },
  ...extra,
});
const page = (id: string, tiles: Tile[]): Page => ({
  id,
  name: id,
  grid: { cols: 2, rows: 2 },
  tiles,
});
const ON = new Set(['button', 'trackpad']);

describe('Trackpad tile', () => {
  it('drives the PC from the deck, and its drags never swipe the page', () => {
    vi.useRealTimers(); // the real requestAnimationFrame
    const onIndex = vi.fn();
    render(
      <PageDeck
        pages={[page('one', [pad()]), page('two', [])]}
        index={0}
        onIndex={onIndex}
        render={(p) => <Grid page={p} enabled={ON} />}
      />,
    );
    const deck = screen.getByTestId('page-strip').parentElement!;
    Object.defineProperty(deck, 'clientWidth', { value: 400 });
    const surface = screen.getByTestId('trackpad-surface');
    expect(surface.style.touchAction).toBe('none');
    const at = (x: number) => ({ clientX: x, clientY: 100, pointerId: 1, isPrimary: true });
    fireEvent.pointerDown(surface, at(300));
    fireEvent.pointerMove(surface, at(250));
    fireEvent.pointerMove(surface, at(100)); // a long leftward drag
    fireEvent.pointerUp(surface, at(100));
    expect(onIndex).not.toHaveBeenCalled();
    // The strip never followed the finger.
    expect(screen.getByTestId('page-strip').style.transform).toBe('translateX(calc(0% + 0px))');
    return vi.waitFor(() => expect(sent[0]).toMatchObject({ type: 'input.pointer' }));
  });

  it('a tap clicks; nothing at all in edit mode or offline', () => {
    const { rerender } = render(<Grid page={page('one', [pad()])} enabled={ON} />);
    const tapPad = () => {
      const s = screen.getByTestId('trackpad-surface');
      fireEvent.pointerDown(s, { clientX: 10, clientY: 10, pointerId: 1, isPrimary: true });
      fireEvent.pointerUp(s, { clientX: 10, clientY: 10, pointerId: 1, isPrimary: true });
    };
    tapPad();
    expect(sent).toEqual([{ type: 'input.button', button: 'left', state: 'click' }]);
    editing = true;
    tapPad();
    editing = false;
    rerender(<Grid page={page('one', [pad()])} enabled={ON} disabled />);
    tapPad();
    expect(sent).toHaveLength(1);
  });

  it('unmounting during drag lock releases the button', () => {
    const { unmount } = render(<Grid page={page('one', [pad()])} enabled={ON} />);
    const s = screen.getByTestId('trackpad-surface');
    fireEvent.pointerDown(s, { clientX: 10, clientY: 10, pointerId: 1, isPrimary: true });
    act(() => void vi.advanceTimersByTime(LONG_PRESS_MS));
    expect(screen.getByText('Holding')).toBeTruthy();
    unmount();
    expect(sent).toEqual([
      { type: 'input.button', button: 'left', state: 'down' },
      { type: 'input.button', button: 'left', state: 'up' },
    ]);
  });

  it('shows the PC’s "ydotoold not running" for a few seconds', () => {
    render(<Grid page={page('one', [pad()])} enabled={ON} />);
    act(() =>
      deliver({ type: 'error', code: 'input_unavailable', message: 'ydotoold not running' }),
    );
    expect(screen.getByText('ydotoold not running')).toBeTruthy();
    act(() => void vi.advanceTimersByTime(5000));
    expect(screen.queryByText('ydotoold not running')).toBeNull();
  });
});
