import { describe, expect, it } from 'vitest';
import type { Tile } from '@controllerdeck/protocol';
import { autoFit, pack } from './autofit';

const tile = (id: string, x: number, y: number, w = 1, h = 1): Tile => ({
  id,
  type: 'button',
  pos: { x, y, w, h },
  props: {},
});

const PORTRAIT = [400, 800] as const;
const LANDSCAPE = [800, 400] as const;

describe('autoFit', () => {
  it('2 tiles: stacked in portrait, side by side in landscape', () => {
    const tiles = [tile('google', 0, 0), tile('search', 1, 0)];
    expect(autoFit(tiles, ...PORTRAIT)).toMatchObject({ cols: 1, rows: 2 });
    expect(autoFit(tiles, ...LANDSCAPE)).toMatchObject({ cols: 2, rows: 1 });
  });

  it('7 tiles: 2×4 in portrait, 4×2 in landscape', () => {
    const tiles = Array.from({ length: 7 }, (_, i) => tile(`t${i}`, i % 4, Math.floor(i / 4)));
    expect(autoFit(tiles, ...PORTRAIT)).toMatchObject({ cols: 2, rows: 4 });
    expect(autoFit(tiles, ...LANDSCAPE)).toMatchObject({ cols: 4, rows: 2 });
  });

  it('keeps the editor reading order (row by row), ignoring gaps', () => {
    const tiles = [tile('c', 3, 5), tile('a', 0, 0), tile('b', 2, 0)];
    const fit = autoFit(tiles, ...PORTRAIT);
    expect(fit.placed.map((p) => p.tile.id)).toEqual(['a', 'b', 'c']);
  });

  it('a single tile fills the whole area', () => {
    expect(autoFit([tile('only', 2, 3)], ...PORTRAIT)).toMatchObject({
      cols: 1,
      rows: 1,
      placed: [{ x: 0, y: 0, w: 1, h: 1 }],
    });
  });

  it('keeps wide and tall tiles their size', () => {
    const fit = autoFit([tile('wide', 0, 0, 2, 1), tile('a', 0, 1), tile('b', 1, 1)], ...PORTRAIT);
    expect(fit.cols).toBeGreaterThanOrEqual(2);
    const wide = fit.placed.find((p) => p.tile.id === 'wide')!;
    expect([wide.w, wide.h]).toEqual([2, 1]);
  });

  it('no tiles → an empty 1×1 layout', () => {
    expect(autoFit([], ...PORTRAIT)).toEqual({ cols: 1, rows: 1, placed: [] });
  });
});

describe('pack', () => {
  it('places tiles first-fit without overlap', () => {
    const fit = pack(
      [tile('tall', 0, 0, 1, 2), tile('a', 0, 0), tile('b', 0, 0), tile('c', 0, 0)],
      2,
    );
    const cells = new Set<string>();
    for (const p of fit.placed)
      for (let y = p.y; y < p.y + p.h; y++)
        for (let x = p.x; x < p.x + p.w; x++) {
          const k = `${x},${y}`;
          expect(cells.has(k)).toBe(false);
          cells.add(k);
        }
    expect(fit).toMatchObject({ cols: 2, rows: 3 });
  });

  it('clamps a tile wider than the column count', () => {
    expect(pack([tile('wide', 0, 0, 4, 1)], 2).placed[0]).toMatchObject({ w: 2 });
  });
});
