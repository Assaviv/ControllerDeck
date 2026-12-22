import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useSensor,
  useSensors,
  type DragMoveEvent,
} from '@dnd-kit/core';
import type { Page, Tile } from '@controllerdeck/protocol';
import { reorderTile, type Cell } from '../builder/layout';
import * as haptics from '../device/haptics';
import { tileSurface } from './colors';
import type { PageTarget } from '../tiles/define';
import { enabledTypes, inertReason, tileDef } from '../tiles/registry';
import { InertTile, TileFace } from '../tiles/InertTile';

export type { PageTarget };

let dragging = false;
/** A tile is being long-press dragged (the page swipe stays out of the way). */
export const isTileDragging = () => dragging;

/**
 * One tile in its cell: the long-press drag handle, then the add-on's own Render (or an
 * inert stand-in when its add-on is off or unknown to this deck).
 */
function GridTile({
  tile,
  at,
  disabled,
  reorder,
  lifted,
  enabled,
  onNavigate,
  onOpenFolder,
}: {
  tile: Tile;
  at: Rect;
  disabled: boolean;
  /** Long-press and drag reorders the deck. */
  reorder: boolean;
  lifted: boolean;
  enabled: ReadonlySet<string>;
  onNavigate?: (target: PageTarget) => boolean;
  onOpenFolder?: (tileId: string) => void;
}) {
  const { setNodeRef, attributes, listeners } = useDraggable({
    id: tile.id,
    disabled: !reorder,
  });
  const host = { style: cellStyle(at), attach: setNodeRef, attributes, listeners, lifted };
  const reason = inertReason(tile.type, enabled);
  const Render = tileDef(tile.type)?.Render;
  if (reason || !Render) return <InertTile tile={tile} host={host} reason={reason ?? 'unknown'} />;
  return (
    <Render
      tile={tile}
      host={host}
      disabled={disabled}
      onNavigate={onNavigate}
      onOpenFolder={onOpenFolder}
    />
  );
}

/** A rectangle of grid cells (0-based). */
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const DEFAULT_ENABLED = enabledTypes(null);

const cellStyle = (at: Rect): React.CSSProperties => ({
  gridColumn: `${at.x + 1} / span ${at.w}`,
  gridRow: `${at.y + 1} / span ${at.h}`,
});

/** Height of the strip the status cell gets below a full grid (px). */
const STRIP = 48;

/**
 * Where the built-in status cell goes: the first free 2×1 spot in reading order, else the
 * first free cell, else null (the grid is full: it gets a strip below the grid instead).
 */
export function statusSpot(page: Page): Rect | null {
  const { cols, rows } = page.grid;
  const used = (x: number, y: number) =>
    page.tiles.some(
      (t) => x >= t.pos.x && x < t.pos.x + t.pos.w && y >= t.pos.y && y < t.pos.y + t.pos.h,
    );
  for (const w of [2, 1])
    for (let y = 0; y < rows; y++)
      for (let x = 0; x + w <= cols; x++)
        if (!used(x, y) && (w === 1 || !used(x + 1, y))) return { x, y, w, h: 1 };
  return null;
}

/** Padding (p-3) and gap (gap-3) of the grid container, in px. */
const PAD = 12;
const GAP = 12;
/** Size used before the first measurement (and in tests, where layout is 0×0). */
const FALLBACK = { w: 360, h: 640 };

/** Tracks the inner size of `ref`'s element; updates on resize and rotation. */
function useInnerSize(ref: RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState(FALLBACK);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth - 2 * PAD;
      const h = el.clientHeight - 2 * PAD;
      if (w > 0 && h > 0) setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/**
 * One config page in play mode, exactly as laid out in the editor: the page's cols×rows,
 * every tile at its own position, in both orientations (what you edit is what you get).
 * Long-press drag moves tiles with the editor's own rule (`reorderTile`).
 */
export function Grid({
  page,
  disabled = false,
  status,
  onReorder,
  onNavigate,
  onOpenFolder,
  enabled = DEFAULT_ENABLED,
}: {
  page: Page;
  disabled?: boolean;
  /** Tile types switched on (Settings → Add-ons); tiles of other types show as off. */
  enabled?: ReadonlySet<string>;
  /** Long-press a tile and drag it onto another to reorder; called with the new page. */
  onReorder?: (page: Page) => void;
  /** A `flow.page` button was pressed; true when the switch happened. */
  onNavigate?: (target: PageTarget) => boolean;
  /** A folder tile was tapped. */
  onOpenFolder?: (tileId: string) => void;
  /**
   * Renders the built-in status cell (settings, connection, focused app). It takes the first
   * free 2×1 (or 1×1) spot, or a strip below a full grid, and stays usable while the buttons
   * are disabled.
   */
  status?: (style: React.CSSProperties) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const size = useInnerSize(ref);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overCell, setOverCell] = useState<Cell | null>(null);
  const suppressClick = useRef(false);
  /** This grid started the current drag (the flag is module-wide: one drag at a time). */
  const draggingHere = useRef(false);
  const reorder = !!onReorder && !disabled;

  // Unmounting mid-drag (a profile or page change) never fires onDragEnd: without this the
  // flag would stay set and block page swipes and auto-switch until the next drag.
  useEffect(
    () => () => {
      if (draggingHere.current) dragging = false;
    },
    [],
  );

  // Long-press to pick a tile up (a quick tap still presses it), like a phone home screen.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { delay: 400, tolerance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 400, tolerance: 8 } }),
  );

  const { cols, rows } = page.grid;
  // Decided on the page before the drag, so the status cell doesn't jump around mid-drag.
  const spot = useMemo(() => (status ? statusSpot(page) : null), [page, status]);
  const strip = !!status && !spot;
  const preview = useMemo(
    () => (activeId && overCell ? reorderTile(page, activeId, overCell) : null),
    [page, activeId, overCell],
  );
  const shown = preview ?? page;
  const active = activeId ? page.tiles.find((t) => t.id === activeId) : undefined;

  /** The grid cell under the pointer, or null outside the grid (padding, the strip). */
  const cellAt = (px: number, py: number): Cell | null => {
    const el = ref.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const pitchX = (size.w + GAP) / cols;
    const pitchY = strip ? (size.h - STRIP) / rows : (size.h + GAP) / rows;
    const x = Math.floor((px - r.left - PAD) / pitchX);
    const y = Math.floor((py - r.top - PAD) / pitchY);
    return x >= 0 && x < cols && y >= 0 && y < rows ? { x, y } : null;
  };

  const onDragMove = (e: DragMoveEvent) => {
    const ev = e.activatorEvent as PointerEvent | TouchEvent;
    const start = 'touches' in ev ? ev.touches[0] : ev;
    if (!start) return;
    const cell = cellAt(start.clientX + e.delta.x, start.clientY + e.delta.y);
    // Outside the grid: keep the last target so the preview holds.
    if (cell) setOverCell((c) => (c && c.x === cell.x && c.y === cell.y ? c : cell));
  };

  const end = (commit: boolean) => {
    dragging = false;
    draggingHere.current = false;
    if (commit && preview) onReorder?.(preview);
    setActiveId(null);
    setOverCell(null);
    // The finger lifting after a drag must not also press the tile.
    suppressClick.current = true;
    window.setTimeout(() => (suppressClick.current = false), 0);
  };

  return (
    <DndContext
      sensors={sensors}
      onDragStart={(e) => {
        dragging = true;
        draggingHere.current = true;
        haptics.tap();
        setActiveId(String(e.active.id));
      }}
      onDragMove={onDragMove}
      onDragEnd={() => end(true)}
      onDragCancel={() => end(false)}
    >
      <div
        ref={ref}
        className="grid h-full gap-3 p-3"
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))${strip ? ` ${STRIP}px` : ''}`,
        }}
        onClickCapture={(e) => {
          if (suppressClick.current) e.stopPropagation();
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {shown.tiles.map((tile) => (
          <GridTile
            key={tile.id}
            tile={tile}
            at={tile.pos}
            disabled={disabled}
            reorder={reorder}
            lifted={tile.id === activeId}
            enabled={enabled}
            onNavigate={onNavigate}
            onOpenFolder={onOpenFolder}
          />
        ))}
        {status && (
          <div className="contents">
            {status(spot ? cellStyle(spot) : { gridColumn: '1 / -1', gridRow: `${rows + 1}` })}
          </div>
        )}
      </div>
      <DragOverlay dropAnimation={null}>
        {active && (
          <div
            className={`flex h-full w-full scale-105 flex-col items-center justify-center gap-2 rounded-3xl shadow-2xl ${tileSurface(active).text}`}
            style={tileSurface(active).style}
          >
            <TileFace tile={active} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
