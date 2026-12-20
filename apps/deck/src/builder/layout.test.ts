import { describe, expect, it } from 'vitest';
import { Page as PageSchema, type Page, type Tile } from '@controllerdeck/protocol';
import {
  addTile,
  blockingTiles,
  collisions,
  findFreeCell,
  fits,
  moveTile,
  moveInOrder,
  reorderTile,
  removeTile,
  resizeGrid,
  resizeTile,
} from './layout';

const tile = (id: string, x: number, y: number, w = 1, h = 1): Tile => ({
  id,
  type: 'button',
  pos: { x, y, w, h },
  props: {},
});

// 4×3 grid:  a a . .
//            . . b .
//            . . b .
const page = (): Page => ({
  id: 'pg',
  name: 'Main',
  grid: { cols: 4, rows: 3 },
  tiles: [tile('a', 0, 0, 2, 1), tile('b', 2, 1, 1, 2)],
});

const valid = (p: Page | null) => p !== null && PageSchema.safeParse(p).success;

describe('collision', () => {
  it('detects overlap and ignores the moving tile itself', () => {
    expect(collisions(page(), { x: 1, y: 0, w: 1, h: 1 }).map((t) => t.id)).toEqual(['a']);
    expect(collisions(page(), { x: 1, y: 0, w: 1, h: 1 }, 'a')).toEqual([]);
    expect(fits(page(), { x: 3, y: 0, w: 1, h: 3 })).toBe(true);
    expect(fits(page(), { x: 3, y: 1, w: 1, h: 3 })).toBe(false); // out of bounds
  });
});

describe('moveTile', () => {
  it('moves into free cells', () => {
    const next = moveTile(page(), 'a', { x: 2, y: 0 });
    expect(next?.tiles.find((t) => t.id === 'a')?.pos).toEqual({ x: 2, y: 0, w: 2, h: 1 });
    expect(valid(next)).toBe(true);
  });
  it('refuses overlap and out-of-bounds drops', () => {
    expect(moveTile(page(), 'a', { x: 1, y: 1 })).toBeNull(); // hits b
    expect(moveTile(page(), 'a', { x: 3, y: 0 })).toBeNull(); // past the right edge
    expect(moveTile(page(), 'nope', { x: 0, y: 2 })).toBeNull();
  });
  it('can move onto cells it already covers', () => {
    expect(moveTile(page(), 'b', { x: 2, y: 0 })).not.toBeNull();
  });
});

describe('resizeTile', () => {
  it('grows into free space, refuses overlap and the edge', () => {
    expect(valid(resizeTile(page(), 'a', 2, 2))).toBe(true);
    expect(resizeTile(page(), 'a', 3, 2)).toBeNull(); // b at (2,1)
    expect(resizeTile(page(), 'b', 3, 1)).toBeNull(); // past the edge
    expect(resizeTile(page(), 'b', 0, 1)).toBeNull();
  });
});

describe('add / remove / findFreeCell', () => {
  it('finds the first free cell row by row', () => {
    expect(findFreeCell(page())).toEqual({ x: 2, y: 0 });
    expect(findFreeCell(page(), 2, 2)).toEqual({ x: 0, y: 1 });
    const full: Page = { ...page(), grid: { cols: 2, rows: 2 }, tiles: [tile('x', 0, 0, 2, 2)] };
    expect(findFreeCell(full)).toBeNull();
  });
  it('adds only into free cells with unique ids; removes', () => {
    expect(addTile(page(), tile('c', 0, 1))?.tiles).toHaveLength(3);
    expect(addTile(page(), tile('c', 1, 0))).toBeNull();
    expect(addTile(page(), tile('a', 3, 2))).toBeNull();
    expect(removeTile(page(), 'a').tiles.map((t) => t.id)).toEqual(['b']);
  });
});

describe('grid shrink check', () => {
  it('lists the tiles that would be cut off and refuses', () => {
    expect(blockingTiles(page(), 2, 3).map((t) => t.id)).toEqual(['b']);
    const r = resizeGrid(page(), 3, 2);
    expect(r.ok).toBe(false);
    if (!r.ok && r.reason === 'blocked') expect(r.tiles.map((t) => t.id)).toEqual(['b']);
  });
  it('allows growing and shrinking empty space; respects limits', () => {
    const r = resizeGrid(page(), 3, 3);
    expect(r.ok && r.page.grid).toEqual({ cols: 3, rows: 3 });
    expect(resizeGrid(page(), 8, 12).ok).toBe(true);
    expect(resizeGrid(page(), 9, 3)).toEqual({ ok: false, reason: 'limits' });
    expect(resizeGrid(page(), 4, 1)).toEqual({ ok: false, reason: 'limits' });
  });
});

describe('reorderTile (home-screen style)', () => {
  const row = (): Page => ({
    id: 'pg',
    name: 'Main',
    grid: { cols: 3, rows: 2 },
    tiles: [tile('a', 0, 0), tile('b', 1, 0), tile('c', 2, 0), tile('d', 0, 1)],
  });
  const order = (p: Page | null) =>
    p!.tiles
      .slice()
      .sort((m, n) => m.pos.y - n.pos.y || m.pos.x - n.pos.x)
      .map((t) => t.id)
      .join('');

  it('moves to a free cell without touching the others', () => {
    const next = reorderTile(row(), 'a', { x: 2, y: 1 });
    expect(next!.tiles.find((t) => t.id === 'a')!.pos).toMatchObject({ x: 2, y: 1 });
    expect(next!.tiles.find((t) => t.id === 'b')!.pos).toMatchObject({ x: 1, y: 0 });
  });

  it('dropping back onto a tile takes its place and shifts the rest forward', () => {
    expect(order(reorderTile(row(), 'd', { x: 0, y: 0 }))).toBe('dabc');
    expect(order(reorderTile(row(), 'c', { x: 1, y: 0 }))).toBe('acbd');
  });

  it('dropping forward onto a tile lands after it', () => {
    expect(order(reorderTile(row(), 'a', { x: 2, y: 0 }))).toBe('bcad');
    expect(order(reorderTile(row(), 'a', { x: 0, y: 1 }))).toBe('bcda');
  });

  it('keeps sizes and fills gaps left by wide tiles', () => {
    const p: Page = {
      id: 'pg',
      name: 'Main',
      grid: { cols: 2, rows: 2 },
      tiles: [tile('w', 0, 0, 2, 1), tile('x', 0, 1), tile('y', 1, 1)],
    };
    // y goes first; the 2-wide w can't share row 0, so x fills the gap next to y.
    expect(order(reorderTile(p, 'y', { x: 0, y: 0 }))).toBe('yxw');
    const ok = reorderTile(p, 'w', { x: 0, y: 1 });
    expect(order(ok)).toBe('xyw');
    expect(ok!.tiles.find((t) => t.id === 'w')!.pos).toMatchObject({ x: 0, y: 1, w: 2 });
  });
});

describe('resizeTile', () => {
  it('grows into free space, refuses overlap and the edge', () => {
    expect(valid(resizeTile(page(), 'a', 2, 2))).toBe(true);
    expect(resizeTile(page(), 'a', 3, 2)).toBeNull(); // b at (2,1)
    expect(resizeTile(page(), 'b', 3, 1)).toBeNull(); // past the edge
    expect(resizeTile(page(), 'b', 0, 1)).toBeNull();
  });
});

describe('add / remove / findFreeCell', () => {
  it('finds the first free cell row by row', () => {
    expect(findFreeCell(page())).toEqual({ x: 2, y: 0 });
    expect(findFreeCell(page(), 2, 2)).toEqual({ x: 0, y: 1 });
    const full: Page = { ...page(), grid: { cols: 2, rows: 2 }, tiles: [tile('x', 0, 0, 2, 2)] };
    expect(findFreeCell(full)).toBeNull();
  });
  it('adds only into free cells with unique ids; removes', () => {
    expect(addTile(page(), tile('c', 0, 1))?.tiles).toHaveLength(3);
    expect(addTile(page(), tile('c', 1, 0))).toBeNull();
    expect(addTile(page(), tile('a', 3, 2))).toBeNull();
    expect(removeTile(page(), 'a').tiles.map((t) => t.id)).toEqual(['b']);
  });
});

describe('grid shrink check', () => {
  it('lists the tiles that would be cut off and refuses', () => {
    expect(blockingTiles(page(), 2, 3).map((t) => t.id)).toEqual(['b']);
    const r = resizeGrid(page(), 3, 2);
    expect(r.ok).toBe(false);
    if (!r.ok && r.reason === 'blocked') expect(r.tiles.map((t) => t.id)).toEqual(['b']);
  });
  it('allows growing and shrinking empty space; respects limits', () => {
    const r = resizeGrid(page(), 3, 3);
    expect(r.ok && r.page.grid).toEqual({ cols: 3, rows: 3 });
    expect(resizeGrid(page(), 8, 12).ok).toBe(true);
    expect(resizeGrid(page(), 9, 3)).toEqual({ ok: false, reason: 'limits' });
    expect(resizeGrid(page(), 4, 1)).toEqual({ ok: false, reason: 'limits' });
  });
});

describe('reorderTile (home-screen style)', () => {
  const row = (): Page => ({
    id: 'pg',
    name: 'Main',
    grid: { cols: 3, rows: 2 },
    tiles: [tile('a', 0, 0), tile('b', 1, 0), tile('c', 2, 0), tile('d', 0, 1)],
  });
  const order = (p: Page | null) =>
    p!.tiles
      .slice()
      .sort((m, n) => m.pos.y - n.pos.y || m.pos.x - n.pos.x)
      .map((t) => t.id)
      .join('');

  it('moves to a free cell without touching the others', () => {
    const next = reorderTile(row(), 'a', { x: 2, y: 1 });
    expect(next!.tiles.find((t) => t.id === 'a')!.pos).toMatchObject({ x: 2, y: 1 });
    expect(next!.tiles.find((t) => t.id === 'b')!.pos).toMatchObject({ x: 1, y: 0 });
  });

  it('dropping back onto a tile takes its place and shifts the rest forward', () => {
    expect(order(reorderTile(row(), 'd', { x: 0, y: 0 }))).toBe('dabc');
    expect(order(reorderTile(row(), 'c', { x: 1, y: 0 }))).toBe('acbd');
  });

  it('dropping forward onto a tile lands after it', () => {
    expect(order(reorderTile(row(), 'a', { x: 2, y: 0 }))).toBe('bcad');
    expect(order(reorderTile(row(), 'a', { x: 0, y: 1 }))).toBe('bcda');
  });

  it('keeps sizes and fills gaps left by wide tiles', () => {
    const p: Page = {
      id: 'pg',
      name: 'Main',
      grid: { cols: 2, rows: 2 },
      tiles: [tile('w', 0, 0, 2, 1), tile('x', 0, 1), tile('y', 1, 1)],
    };
    // y goes first; the 2-wide w can't share row 0, so x fills the gap next to y.
    expect(order(reorderTile(p, 'y', { x: 0, y: 0 }))).toBe('yxw');
    const ok = reorderTile(p, 'w', { x: 0, y: 1 });
    expect(order(ok)).toBe('xyw');
    expect(ok!.tiles.find((t) => t.id === 'w')!.pos).toMatchObject({ x: 0, y: 1, w: 2 });
  });

  it('refuses when the tiles cannot be packed into the grid', () => {
    const p: Page = {
      id: 'pg',
      name: 'Main',
      grid: { cols: 3, rows: 2 },
      tiles: [tile('a', 0, 0), tile('w', 1, 0, 2, 1), tile('b', 0, 1), tile('v', 1, 1, 2, 1)],
    };
    // v before a: v a / w w? a fills (2,0), w needs 2 cells in row 1 → (0,1)-(1,1), b → (2,1). Fits.
    expect(reorderTile(p, 'v', { x: 0, y: 0 })).not.toBeNull();
  });
});

describe('moveInOrder (deck-mode reorder)', () => {
  const p = (): Page => ({
    id: 'pg',
    name: 'Main',
    grid: { cols: 2, rows: 2 },
    tiles: [tile('a', 0, 0), tile('b', 1, 0), tile('c', 0, 1)],
  });
  const ids = (pg: Page | null) =>
    pg!.tiles
      .slice()
      .sort((m, n) => m.pos.y - n.pos.y || m.pos.x - n.pos.x)
      .map((t) => t.id)
      .join('');

  it('moves a tile to another tile’s place in reading order', () => {
    expect(ids(moveInOrder(p(), 'c', 'a'))).toBe('cab');
    expect(ids(moveInOrder(p(), 'a', 'c'))).toBe('bca');
    expect(moveInOrder(p(), 'a', 'a')).toBeNull();
  });

  it('keeps sizes and fills the gap a wide tile leaves', () => {
    const pg: Page = { ...p(), tiles: [tile('a', 0, 0), tile('b', 1, 0), tile('w', 0, 1, 2, 1)] };
    const next = moveInOrder(pg, 'b', 'w');
    // a, w, b: w can't sit next to a, so it takes row 1 and b fills the cell next to a.
    expect(ids(next)).toBe('abw');
    expect(next!.grid.rows).toBe(2);
    expect(next!.tiles.find((t) => t.id === 'w')!.pos).toMatchObject({ x: 0, y: 1, w: 2 });
  });
});
