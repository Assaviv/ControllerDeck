import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { Page, SliderProps, Tile, TilePos } from '@controllerdeck/protocol';

// A page laid out for the other way of holding the phone (6×3 held upright) is turned with it:
// every tile keeps its physical place on the glass and only its icon and text turn, so 6×3
// becomes 3×6. Only the view turns. The config keeps the page as it was made, and edits on a
// turned page are turned back (`useTurnedPage`).

/** Which way the layout turns on the screen; the phone itself went the other way. */
export type Turn = 'cw' | 'ccw';
type Held = 'portrait' | 'landscape-primary' | 'landscape-secondary';

/** How to show a `cols`×`rows` page on a phone held this way; null = as it is. */
export function turnFor(grid: Page['grid'], held: Held | null): Turn | null {
  if (!held || grid.cols === grid.rows) return null;
  const wide = grid.cols > grid.rows;
  // Upright can't tell which side was up before: assume the usual one (landscape-primary).
  if (held === 'portrait') return wide ? 'cw' : null;
  if (wide) return null;
  return held === 'landscape-primary' ? 'ccw' : 'cw';
}

const inverse = (turn: Turn): Turn => (turn === 'cw' ? 'ccw' : 'cw');

export function turnPos({ x, y, w, h }: TilePos, grid: Page['grid'], turn: Turn): TilePos {
  return turn === 'cw'
    ? { x: grid.rows - y - h, y: x, w: h, h: w }
    : { x: y, y: grid.cols - x - w, w: h, h: w };
}

function turnTile(tile: Tile, grid: Page['grid'], turn: Turn): Tile {
  const pos = turnPos(tile.pos, grid, turn);
  // A long slider keeps running along its long side.
  if (tile.type !== 'slider' || pos.w === pos.h) return { ...tile, pos };
  const was = (tile.props as Partial<SliderProps>).orientation ?? 'vertical';
  const orientation = was === 'vertical' ? 'horizontal' : 'vertical';
  return { ...tile, pos, props: { ...tile.props, orientation } };
}

export function turnPage(page: Page, turn: Turn | null): Page {
  if (!turn) return page;
  return {
    ...page,
    grid: { cols: page.grid.rows, rows: page.grid.cols },
    tiles: page.tiles.map((t) => turnTile(t, page.grid, turn)),
  };
}

/** Phones and tablets only: a PC window has no "way it is held". */
function heldNow(): Held | null {
  if (!globalThis.matchMedia?.('(pointer: coarse)').matches) return null;
  // Not the viewport's shape: the on-screen keyboard can make an upright one wide.
  const type = globalThis.screen?.orientation?.type;
  if (!type) return null;
  return type.startsWith('portrait') ? 'portrait' : (type as Held);
}

function onHeldChange(notify: () => void) {
  const orientation = globalThis.screen?.orientation;
  orientation?.addEventListener?.('change', notify);
  return () => orientation?.removeEventListener?.('change', notify);
}

/** `page` as this phone shows it now, and the way back for a page edited in that view. */
export function useTurnedPage(page: Page | undefined) {
  const held = useSyncExternalStore(onHeldChange, heldNow);
  const turn = page ? turnFor(page.grid, held) : null;
  const view = useMemo(() => page && turnPage(page, turn), [page, turn]);
  const back = useCallback((p: Page) => turnPage(p, turn && inverse(turn)), [turn]);
  return { view, back, turn };
}
