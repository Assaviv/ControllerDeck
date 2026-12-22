// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  TILE_TYPES,
  type ClientMessage,
  type Page,
  type ServerMessage,
  type Tile,
} from '@controllerdeck/protocol';
import { fakeSocket, tick } from '../../state/status.fixture';

// The deck socket: records slider.set, lets a test deliver slider.error.
const sent: ClientMessage[] = [];
const listeners = new Set<(m: ServerMessage) => void>();
const deliver = (m: ServerMessage) => listeners.forEach((fn) => fn(m));
let congested = false;
vi.mock('../../net/socket', () => ({
  socket: {
    get congested() {
      return congested;
    },
    invokeTile: vi.fn(),
    send: (m: ClientMessage) => (sent.push(m), true),
    onMessage: (fn: (m: ServerMessage) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  },
}));
vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));
let editing = false;
vi.mock('../../state/config', async (orig) => ({
  ...(await orig<typeof import('../../state/config')>()),
  isEditing: () => editing,
}));

const { initStatusSync } = await import('../../state/status');
const { Grid, isTileDragging } = await import('../../ui/Grid');
const { PageDeck } = await import('../../ui/PageDeck');
const { tileDef } = await import('../registry');
const { newTile } = await import('../../builder/AddTileSheet');
const { setVibrationEnabled } = await import('../../device/haptics');
const { HOLD_MS } = await import('./SliderTile');
const { SliderEditor } = await import('./SliderEditor');
const { band, barValue, fractionOf, valueText } = await import('./logic');

const status = fakeSocket();
initStatusSync(status.socket);
status.helloOk();

// requestAnimationFrame under test control: frames run only when the test says so.
let frames: FrameRequestCallback[] = [];
const runFrame = () => {
  const f = frames;
  frames = [];
  act(() => f.forEach((cb) => cb(0)));
};
const vibrate = vi.fn();

beforeEach(() => {
  sent.length = 0;
  frames = [];
  editing = false;
  vibrate.mockClear();
  setVibrationEnabled(true);
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(async () => {
  cleanup();
  await act(tick);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const sl = (id: string, props: Record<string, unknown> = {}, extra: Partial<Tile> = {}): Tile => ({
  id,
  type: 'slider',
  pos: { x: 0, y: 0, w: 1, h: 2 },
  props: { target: 'volume', orientation: 'vertical', style: 'bar', ...props },
  ...extra,
});
const page = (id: string, tiles: Tile[]): Page => ({
  id,
  name: id,
  grid: { cols: 3, rows: 2 },
  tiles,
});

/** Renders the tiles and gives every track a 40×200 box at (0,0) (happy-dom has no layout). */
async function show(tiles: Tile[], values: Record<string, unknown> = {}, disabled = false) {
  const r = render(<Grid page={page('main', tiles)} disabled={disabled} />);
  await act(tick);
  act(() => Object.entries(values).forEach(([k, v]) => status.patch(k, v)));
  boxTracks();
  return r;
}
function boxTracks(w = 40, h = 200) {
  for (const el of screen.queryAllByTestId('slider-track'))
    el.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0 }) as DOMRect;
}
const track = (i = 0) => screen.getAllByTestId('slider-track')[i]!;
const down = (el: Element, x: number, y: number) =>
  fireEvent.pointerDown(el, { clientX: x, clientY: y, pointerId: 1, isPrimary: true });
const move = (el: Element, x: number, y: number) =>
  fireEvent.pointerMove(el, { clientX: x, clientY: y, pointerId: 1 });
const up = (el: Element, x: number, y: number) =>
  fireEvent.pointerUp(el, { clientX: x, clientY: y, pointerId: 1, isPrimary: true });
const sets = () => sent.filter((m) => m.type === 'slider.set');
const ticks = () => vibrate.mock.calls.filter((c) => c[0] === 6).length;

describe('slider tile: add-on', () => {
  it('is on by default, has no action, and a new tile is valid', () => {
    const def = tileDef('slider')!;
    expect(def).toMatchObject({ hasAction: false, defaultSize: { w: 1, h: 2 } });
    expect(TILE_TYPES.slider.defaultEnabled).toBe(true);
    const t = newTile(def, { x: 0, y: 0 }, page('p', []));
    expect(TILE_TYPES.slider.propsSchema.safeParse(t.props).success).toBe(true);
  });

  it('editor switches target, look and direction (direction only for a bar)', () => {
    const onChange = vi.fn();
    const { rerender } = render(<SliderEditor tile={sl('s')} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Brightness' }));
    expect(onChange).toHaveBeenLastCalledWith({
      props: { target: 'brightness', orientation: 'vertical', style: 'bar' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Horizontal' }));
    expect(onChange).toHaveBeenLastCalledWith({
      props: { target: 'volume', orientation: 'horizontal', style: 'bar' },
    });
    rerender(<SliderEditor tile={sl('s', { style: 'dial' })} onChange={onChange} />);
    expect(screen.queryByRole('button', { name: 'Horizontal' })).toBeNull();
  });
});

describe('slider tile: logic', () => {
  it('maps state values to the track and the readout', () => {
    expect(fractionOf('volume', { percent: 130, muted: false })).toBe(1);
    expect(fractionOf('brightness', null)).toBeNull();
    expect(fractionOf('seek', { positionSec: 30, lengthSec: 120 })).toBe(0.25);
    expect(fractionOf('seek', { positionSec: 30, lengthSec: 0 })).toBeNull();
    expect(fractionOf('scroll', undefined)).toBe(0.5);
    expect(valueText('volume', { percent: 30, muted: true }, null)).toBe('Muted');
    expect(valueText('volume', { percent: 30, muted: false }, 0.42)).toBe('42%');
    expect(valueText('brightness', null, null)).toBe('No backlight');
    expect(valueText('seek', { positionSec: 65, lengthSec: 200 }, null)).toBe('1:05 / 3:20');
    expect(valueText('seek', { positionSec: 0, lengthSec: 200 }, 0.5)).toBe('1:40 / 3:20');
    expect(valueText('volume', undefined, null)).toBe('—');
  });

  it('a bar drag is relative: up and right raise it, clamped', () => {
    expect(barValue(0.3, 0, -20, 200, 'vertical')).toBeCloseTo(0.4);
    expect(barValue(0.3, 20, 0, 200, 'horizontal')).toBeCloseTo(0.4);
    expect(barValue(0.9, 0, -100, 200, 'vertical')).toBe(1);
    expect([band(0), band(0.099), band(0.1), band(1)]).toEqual([0, 0, 1, 10]);
  });
});

describe('slider tile: dragging', () => {
  it('sends at most once per frame (the latest value) and a final value on release', async () => {
    await show([sl('v')], { volume: { percent: 30, muted: false } });
    const t = track();
    expect(t.getAttribute('aria-valuenow')).toBe('30');
    down(t, 20, 100);
    move(t, 20, 80);
    move(t, 20, 60);
    move(t, 20, 40); // +60px of 200 → +0.3
    expect(sets()).toEqual([]);
    runFrame();
    expect(sets()).toEqual([{ type: 'slider.set', tileId: 'v', value: 0.6 }]);
    runFrame(); // nothing moved: nothing sent
    expect(sets()).toHaveLength(1);
    move(t, 20, 30);
    up(t, 20, 30);
    expect(sets()).toEqual([
      { type: 'slider.set', tileId: 'v', value: 0.6 },
      { type: 'slider.set', tileId: 'v', value: 0.65 },
    ]);
  });

  it('slow connection: waits, then sends only the latest value; release always sends', async () => {
    await show([sl('v')], { volume: { percent: 30, muted: false } });
    const t = track();
    congested = true;
    down(t, 20, 100);
    move(t, 20, 80);
    runFrame();
    move(t, 20, 60);
    runFrame();
    expect(sets()).toEqual([]);
    expect(t.getAttribute('aria-valuenow')).toBe('50'); // the thumb still follows the finger
    congested = false;
    runFrame();
    expect(sets().map((m) => (m as { value: number }).value)).toEqual([0.5]);
    congested = true;
    move(t, 20, 40);
    runFrame();
    up(t, 20, 40);
    congested = false;
    expect(sets().map((m) => (m as { value: number }).value)).toEqual([0.5, 0.6]);
  });

  it("ignores the PC's values while dragging, and shows them again after release", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    await show([sl('v')], { volume: { percent: 30, muted: false } });
    const t = track();
    down(t, 20, 100);
    move(t, 20, 60);
    runFrame();
    act(() => status.patch('volume', { percent: 31, muted: false })); // a stale poll
    expect(t.getAttribute('aria-valuenow')).toBe('50');
    up(t, 20, 60);
    act(() => status.patch('volume', { percent: 49, muted: false }));
    expect(t.getAttribute('aria-valuenow')).toBe('50'); // held a moment
    act(() => vi.advanceTimersByTime(HOLD_MS));
    expect(t.getAttribute('aria-valuenow')).toBe('49');
  });

  it('ticks every 10%, and not at all with vibration off', async () => {
    await show([sl('v')], { volume: { percent: 30, muted: false } });
    const t = track();
    down(t, 20, 100);
    move(t, 20, 90); // 0.35: same band
    move(t, 20, 70); // 0.45
    move(t, 20, 50); // 0.55
    move(t, 20, 30); // 0.65
    expect(ticks()).toBe(3);
    up(t, 20, 30);

    setVibrationEnabled(false);
    down(t, 20, 100);
    move(t, 20, 0);
    up(t, 20, 0);
    expect(ticks()).toBe(3);
  });

  it('does nothing in edit mode or while disabled', async () => {
    await show([sl('v')], { volume: { percent: 30, muted: false } });
    editing = true;
    down(track(), 20, 100);
    move(track(), 20, 0);
    runFrame();
    up(track(), 20, 0);
    expect(sets()).toEqual([]);
    cleanup();
    editing = false;
    await show([sl('v')], { volume: { percent: 30, muted: false } }, true);
    down(track(), 20, 100);
    move(track(), 20, 0);
    up(track(), 20, 0);
    expect(sets()).toEqual([]);
  });

  it('a dial turns with the finger: clockwise raises it', async () => {
    await show([sl('d', { style: 'dial' })], { volume: { percent: 50, muted: false } });
    boxTracks(200, 200);
    const t = track();
    // From the top (12 o'clock) to 3 o'clock: +90° of 270° ≈ +0.33.
    down(t, 100, 0);
    move(t, 170, 30);
    move(t, 200, 100);
    up(t, 200, 100);
    const last = sets().at(-1) as { value: number };
    expect(last.value).toBeCloseTo(0.5 + 1 / 3, 2);
  });

  it('scroll springs back: centre on release, and keeps telling the PC while held', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    await show([sl('s', { target: 'scroll' })]);
    const t = track();
    expect(t.getAttribute('aria-valuenow')).toBe('50');
    down(t, 20, 100);
    move(t, 20, 40); // pulled up by 0.3
    runFrame();
    expect(sets().at(-1)).toEqual({ type: 'slider.set', tileId: 's', value: 0.8 });
    act(() => vi.advanceTimersByTime(1000));
    expect(sets().length).toBe(3); // two keep-alives
    up(t, 20, 40);
    expect(sets().at(-1)).toEqual({ type: 'slider.set', tileId: 's', value: 0.5 });
    expect(t.getAttribute('aria-valuenow')).toBe('50');
    act(() => vi.advanceTimersByTime(2000));
    expect(sets().length).toBe(4); // no keep-alive after release
  });

  it('a slider.error for this tile buzzes and flashes', async () => {
    await show([sl('v'), sl('w', {}, { pos: { x: 1, y: 0, w: 1, h: 2 } })]);
    act(() => deliver({ type: 'slider.error', tileId: 'v', error: 'wpctl is not installed' }));
    expect(document.querySelector('[data-tile="v"]')!.getAttribute('data-flash')).toBe('err');
    expect(document.querySelector('[data-tile="w"]')!.getAttribute('data-flash')).toBe('idle');
    expect(vibrate).toHaveBeenCalledWith([40, 60, 40]);
  });
});

describe('slider tile: long-press', () => {
  const start = async (moveTo?: number) => {
    render(<Grid page={page('main', [sl('a')])} onReorder={() => {}} />);
    await act(tick);
    act(() => status.patch('volume', { percent: 50, muted: false }));
    boxTracks();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const el = track();
    down(el, 20, 100);
    fireEvent.mouseDown(el, { button: 0, clientX: 20, clientY: 100 });
    if (moveTo !== undefined) {
      move(el, 20, moveTo);
      fireEvent.mouseMove(document, { clientX: 20, clientY: moveTo });
      act(() => frames.splice(0).forEach((f) => f(0)));
    }
    act(() => vi.advanceTimersByTime(500));
  };

  it('held still, picks the tile up and leaves the value alone', async () => {
    await start();
    expect(isTileDragging()).toBe(true);
    move(track(), 20, 20);
    up(track(), 20, 20);
    expect(sets()).toEqual([]);
  });

  it('puts back what a slight movement before the pick-up changed', async () => {
    await start(97);
    expect(isTileDragging()).toBe(true);
    expect(sets()).toHaveLength(2);
    expect(sets()[1]).toMatchObject({ value: 0.5 });
  });

  it('moved right away, slides and does not pick the tile up', async () => {
    await start(60);
    expect(isTileDragging()).toBe(false);
    expect(sets()).toHaveLength(1);
  });
});

describe('slider tile: page swipe', () => {
  it('a horizontal drag on a slider never turns the page', async () => {
    const onIndex = vi.fn();
    const pages = [
      page('one', [sl('h', { orientation: 'horizontal' }, { pos: { x: 0, y: 0, w: 3, h: 1 } })]),
      page('two', []),
    ];
    render(
      <PageDeck pages={pages} index={0} onIndex={onIndex} render={(p) => <Grid page={p} />} />,
    );
    await act(tick);
    boxTracks(300, 40);
    const strip = screen.getByTestId('page-strip').parentElement!;
    Object.defineProperty(strip, 'clientWidth', { value: 400 });
    const t = track();
    down(t, 250, 20);
    move(t, 150, 20);
    move(t, 50, 20);
    runFrame();
    up(t, 50, 20);
    expect(onIndex).not.toHaveBeenCalled();
    expect(sets().length).toBeGreaterThan(0);

    // The same swipe on the empty part of the page still turns it.
    fireEvent.pointerDown(strip, { clientX: 250, clientY: 300, pointerId: 2, isPrimary: true });
    fireEvent.pointerMove(strip, { clientX: 150, clientY: 300, pointerId: 2 });
    fireEvent.pointerUp(strip, { clientX: 50, clientY: 300, pointerId: 2, isPrimary: true });
    expect(onIndex).toHaveBeenCalledWith(1);
  });
});
