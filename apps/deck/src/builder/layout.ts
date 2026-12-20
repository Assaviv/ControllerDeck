import {
  GRID_LIMITS,
  type Config,
  type Page,
  type Tile,
  type TilePos,
} from '@controllerdeck/protocol';

// Pure layout helpers for the grid editor. Each returns a new Page, or null when the change
// is refused (outside the grid or overlapping). The full config is still validated by the
// protocol schema (`Config.safeParse`) before every save.

export interface Cell {
  x: number;
  y: number;
}

const overlaps = (a: TilePos, b: TilePos) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const inBounds = (pos: TilePos, cols: number, rows: number) =>
  pos.x >= 0 &&
  pos.y >= 0 &&
  pos.w >= 1 &&
  pos.h >= 1 &&
  pos.x + pos.w <= cols &&
  pos.y + pos.h <= rows;

/** Tiles (other than `ignoreId`) that `pos` would overlap. */
export function collisions(page: Page, pos: TilePos, ignoreId?: string): Tile[] {
  return page.tiles.filter((t) => t.id !== ignoreId && overlaps(t.pos, pos));
}

/** True when `pos` is inside the grid and free (ignoring tile `ignoreId`). */
export function fits(page: Page, pos: TilePos, ignoreId?: string): boolean {
  return (
    inBounds(pos, page.grid.cols, page.grid.rows) && collisions(page, pos, ignoreId).length === 0
  );
}

function place(page: Page, id: string, pos: TilePos): Page | null {
  const tile = page.tiles.find((t) => t.id === id);
  if (!tile || !fits(page, pos, id)) return null;
  return { ...page, tiles: page.tiles.map((t) => (t.id === id ? { ...t, pos } : t)) };
}

export function moveTile(page: Page, id: string, to: Cell): Page | null {
  const tile = page.tiles.find((t) => t.id === id);
  return tile ? place(page, id, { ...tile.pos, x: to.x, y: to.y }) : null;
}

export function resizeTile(page: Page, id: string, w: number, h: number): Page | null {
  const tile = page.tiles.find((t) => t.id === id);
  return tile ? place(page, id, { ...tile.pos, w, h }) : null;
}

export function addTile(page: Page, tile: Tile): Page | null {
  if (page.tiles.some((t) => t.id === tile.id) || !fits(page, tile.pos)) return null;
  return { ...page, tiles: [...page.tiles, tile] };
}

export function removeTile(page: Page, id: string): Page {
  return { ...page, tiles: page.tiles.filter((t) => t.id !== id) };
}

/** First free cell area of w×h, scanning row by row; null when the page is full. */
export function findFreeCell(page: Page, w = 1, h = 1): Cell | null {
  for (let y = 0; y + h <= page.grid.rows; y++) {
    for (let x = 0; x + w <= page.grid.cols; x++) {
      if (fits(page, { x, y, w, h })) return { x, y };
    }
  }
  return null;
}

/** Tiles that would be cut off if the grid became cols×rows. */
export function blockingTiles(page: Page, cols: number, rows: number): Tile[] {
  return page.tiles.filter((t) => !inBounds(t.pos, cols, rows));
}

export type GridChange =
  | { ok: true; page: Page }
  | { ok: false; reason: 'limits' }
  | { ok: false; reason: 'blocked'; tiles: Tile[] };

/** Changes the page size. Refused outside the protocol limits or while tiles would be cut off. */
export function resizeGrid(page: Page, cols: number, rows: number): GridChange {
  const { minCols, maxCols, minRows, maxRows } = GRID_LIMITS;
  if (cols < minCols || cols > maxCols || rows < minRows || rows > maxRows) {
    return { ok: false, reason: 'limits' };
  }
  const tiles = blockingTiles(page, cols, rows);
  if (tiles.length) return { ok: false, reason: 'blocked', tiles };
  return { ok: true, page: { ...page, grid: { cols, rows } } };
}

/** Clamps a w×h so the tile stays inside the grid from its position. */
export function clampSize(pos: TilePos, cols: number, rows: number) {
  return {
    w: Math.max(1, Math.min(pos.w, cols - pos.x)),
    h: Math.max(1, Math.min(pos.h, rows - pos.y)),
  };
}

// ---------- Config helpers ----------

/** The page being shown/edited: the active profile's first page (page navigation is 03/06). */
export function currentPage(config: Config | null): Page | undefined {
  const profile = config?.profiles.find((p) => p.id === config.activeProfileId);
  return profile?.pages[0];
}

/** Returns a new config with page `pageId` replaced by `next`. */
export function replacePage(config: Config, pageId: string, next: Page): Config {
  return {
    ...config,
    profiles: config.profiles.map((p) => ({
      ...p,
      pages: p.pages.map((g) => (g.id === pageId ? next : g)),
    })),
  };
}
