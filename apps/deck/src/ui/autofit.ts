import type { Tile } from '@controllerdeck/protocol';

/** A tile's cell rectangle in the auto-fit layout (0-based). */
export interface Placed {
  tile: Tile;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Fit {
  cols: number;
  rows: number;
  placed: Placed[];
}

/** Upper bound on columns tried; more than this makes buttons too small to tap anyway. */
const MAX_COLS = 12;

/** Reading order of the editor layout: top-to-bottom, then left-to-right. */
function readingOrder(tiles: readonly Tile[]): Tile[] {
  return [...tiles].sort((a, b) => a.pos.y - b.pos.y || a.pos.x - b.pos.x);
}

/** First-fit packing of `tiles` (in order) into `cols` columns. Rows grow as needed. */
export function pack(tiles: readonly Tile[], cols: number): Fit {
  const used: boolean[][] = [];
  const free = (x: number, y: number, w: number, h: number) => {
    for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) if (used[r]?.[c]) return false;
    return true;
  };
  const placed: Placed[] = [];
  let rows = 0;
  for (const tile of tiles) {
    const w = Math.min(tile.pos.w, cols);
    const h = tile.pos.h;
    let done = false;
    for (let y = 0; !done; y++) {
      for (let x = 0; x + w <= cols; x++) {
        if (!free(x, y, w, h)) continue;
        for (let r = y; r < y + h; r++) {
          const row = (used[r] ??= []);
          for (let c = x; c < x + w; c++) row[c] = true;
        }
        placed.push({ tile, x, y, w, h });
        rows = Math.max(rows, y + h);
        done = true;
        break;
      }
    }
  }
  return { cols, rows: Math.max(rows, 1), placed };
}

/**
 * Choose the column count that makes buttons as large as possible for a `width`×`height`
 * area (pixels, already without padding), then pack the tiles in reading order.
 *
 * "As large as possible" = the largest shorter side of a cell, so buttons stay close to
 * square instead of becoming thin strips. Ties go to the layout with fewer empty cells.
 */
export function autoFit(tiles: readonly Tile[], width: number, height: number, gap = 12): Fit {
  if (tiles.length === 0) return { cols: 1, rows: 1, placed: [] };
  const ordered = readingOrder(tiles);
  const area = ordered.reduce((n, t) => n + t.pos.w * t.pos.h, 0);
  const minCols = Math.min(
    MAX_COLS,
    ordered.reduce((n, t) => Math.max(n, t.pos.w), 1),
  );
  const maxCols = Math.max(minCols, Math.min(MAX_COLS, area));

  let best: { fit: Fit; side: number; empty: number } | undefined;
  for (let cols = minCols; cols <= maxCols; cols++) {
    const fit = pack(ordered, cols);
    const cellW = (width - gap * (cols - 1)) / cols;
    const cellH = (height - gap * (fit.rows - 1)) / fit.rows;
    const side = Math.min(cellW, cellH);
    const empty = cols * fit.rows - area;
    if (
      !best ||
      side > best.side + 0.5 ||
      (Math.abs(side - best.side) <= 0.5 && empty < best.empty)
    ) {
      best = { fit, side, empty };
    }
  }
  return best!.fit;
}
