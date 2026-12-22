// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Page, Tile } from '@controllerdeck/protocol';
import { turnFor, turnPage, useTurnedPage } from './turn';

const tile = (id: string, x: number, y: number, w = 1, h = 1): Tile => ({
  id,
  type: 'button',
  pos: { x, y, w, h },
  props: {},
});
const slider: Tile = {
  ...tile('vol', 3, 2, 2, 1),
  type: 'slider',
  props: { target: 'volume', orientation: 'horizontal', style: 'bar' },
};
const wide: Page = {
  id: 'p',
  name: 'P',
  grid: { cols: 6, rows: 3 },
  tiles: [tile('a', 0, 0), tile('f', 5, 0), tile('m', 0, 2), slider],
};
const at = (p: Page) => Object.fromEntries(p.tiles.map((t) => [t.id, t.pos]));

describe('turnFor', () => {
  const tall = { cols: 4, rows: 6 };
  it('turns a page only when the phone is held the other way', () => {
    expect(turnFor(wide.grid, 'portrait')).toBe('cw');
    expect(turnFor(wide.grid, 'landscape-primary')).toBeNull();
    expect(turnFor(tall, 'portrait')).toBeNull();
    expect(turnFor(tall, 'landscape-primary')).toBe('ccw');
    expect(turnFor(tall, 'landscape-secondary')).toBe('cw');
  });
  it('leaves square pages and PCs alone', () => {
    expect(turnFor({ cols: 4, rows: 4 }, 'portrait')).toBeNull();
    expect(turnFor(wide.grid, null)).toBeNull();
  });
});

describe('turnPage', () => {
  it('keeps every tile in its physical place: the left column becomes the top row', () => {
    const p = turnPage(wide, 'cw');
    expect(p.grid).toEqual({ cols: 3, rows: 6 });
    expect(at(p)).toEqual({
      a: { x: 2, y: 0, w: 1, h: 1 },
      f: { x: 2, y: 5, w: 1, h: 1 },
      m: { x: 0, y: 0, w: 1, h: 1 },
      vol: { x: 0, y: 3, w: 1, h: 2 },
    });
    // The slider still runs along its long side.
    expect(p.tiles[3]!.props).toMatchObject({ orientation: 'vertical' });
  });
  it('turning back gives the saved page, both ways round', () => {
    expect(turnPage(turnPage(wide, 'cw'), 'ccw')).toEqual(wide);
    expect(turnPage(turnPage(wide, 'ccw'), 'cw')).toEqual(wide);
    expect(turnPage(wide, null)).toBe(wide);
  });
});

describe('useTurnedPage', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  it('follows the phone as it is turned, and turns edits back', () => {
    let type = 'landscape-primary';
    let notify = () => {};
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('screen', {
      orientation: {
        get type() {
          return type;
        },
        addEventListener: (_: string, f: () => void) => (notify = f),
        removeEventListener: () => {},
      },
    });
    let seen!: ReturnType<typeof useTurnedPage>;
    const Probe = () => {
      seen = useTurnedPage(wide);
      return null;
    };
    render(<Probe />);
    expect(seen.view).toBe(wide);
    type = 'portrait-primary';
    act(() => notify());
    expect(seen.view!.grid).toEqual({ cols: 3, rows: 6 });
    // Move "a" one cell down as seen upright: one cell to the right on the saved page.
    const view = seen.view!;
    const moved = view.tiles.map((t) => (t.id === 'a' ? { ...t, pos: { ...t.pos, y: 1 } } : t));
    expect(at(seen.back({ ...view, tiles: moved })).a).toEqual({ x: 1, y: 0, w: 1, h: 1 });
  });
});
