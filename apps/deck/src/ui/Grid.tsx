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
import { moveInOrder } from '../builder/layout';
import { socket } from '../net/socket';
import * as haptics from '../device/haptics';
import { TileIcon } from './icons';
import { tileSurface } from './colors';
import { isNeutral } from '../state/prompt';
import { isEditing } from '../state/config';
import { outputStore } from '../state/output';
import { invokeTimeoutMs } from '../net/timeouts';
import { autoFit, type Placed } from './autofit';

type Flash = 'idle' | 'busy' | 'ok' | 'err';

/** Where a `flow.page` button points (handled on the deck, never sent to the PC). */
export interface PageTarget {
  pageId?: string;
  profileId?: string;
}

let dragging = false;
/** A tile is being long-press dragged (the page swipe stays out of the way). */
export const isTileDragging = () => dragging;

/** Feedback classes (index.css). The tile's own colour stays underneath in every state. */
const FLASH_CLS: Record<Flash, string> = {
  idle: '',
  busy: 'deck-flash-busy',
  ok: 'deck-flash-ok',
  err: 'deck-flash-err',
};

/** The tile's face: icon and label on its colour. Shared by the button and the drag ghost. */
function Face({ tile }: { tile: Tile }) {
  return (
    <>
      <TileIcon name={tile.icon} />
      {tile.label && <span className="truncate px-1 text-sm font-semibold">{tile.label}</span>}
    </>
  );
}

function Button({
  tile,
  at,
  disabled,
  reorder,
  lifted,
  onNavigate,
}: {
  tile: Tile;
  at: Omit<Placed, 'tile'>;
  disabled: boolean;
  /** Long-press and drag reorders the deck. */
  reorder: boolean;
  /** This tile is being dragged: its slot shows as a faint placeholder. */
  lifted: boolean;
  onNavigate?: (target: PageTarget) => boolean;
}) {
  const [flash, setFlash] = useState<Flash>('idle');
  const surface = tileSurface(tile);
  const { setNodeRef, attributes, listeners } = useDraggable({
    id: tile.id,
    disabled: !reorder,
  });

  const press = async () => {
    if (isEditing() || !tile.action) return;
    haptics.tap();
    if (tile.action.connector === 'flow.page') {
      // Page switching happens right here on the phone.
      const ok = onNavigate?.(tile.action.params as PageTarget) ?? false;
      if (!ok) haptics.error();
      setFlash(ok ? 'ok' : 'err');
      window.setTimeout(() => setFlash('idle'), 600);
      return;
    }
    setFlash('busy');
    let ok: boolean;
    try {
      const r = await socket.invokeTile(tile.id, invokeTimeoutMs(tile.action));
      // A cancelled prompt: back to idle, no error vibration.
      if (isNeutral(r)) return setFlash('idle');
      ok = r.ok;
      if (r.ok && r.output) outputStore.getState().show(r.output, tile.label || 'Output');
    } catch {
      ok = false;
    }
    if (!ok) haptics.error();
    setFlash(ok ? 'ok' : 'err');
    window.setTimeout(() => setFlash('idle'), 600);
  };

  return (
    <button
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={press}
      // A tile without an action is not `disabled`, so it can still be long-pressed and moved.
      disabled={disabled}
      aria-disabled={!tile.action || undefined}
      style={{ ...cellStyle(at), ...surface.style, touchAction: 'manipulation' }}
      data-flash={flash}
      data-color={surface.base}
      className={`flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 rounded-3xl transition-[transform,filter] duration-100 active:scale-[0.93] active:brightness-125 disabled:opacity-40 disabled:saturate-50 aria-disabled:opacity-40 aria-disabled:saturate-50 ${surface.text} ${FLASH_CLS[flash]} ${lifted ? 'opacity-30' : ''}`}
    >
      <Face tile={tile} />
    </button>
  );
}

/** Placeholder for the status cell: sorts after every real tile in reading order. */
const STATUS_TILE: Tile = {
  id: '__status',
  type: 'status',
  pos: { x: Number.MAX_SAFE_INTEGER, y: Number.MAX_SAFE_INTEGER, w: 2, h: 1 },
  props: {},
};

const withStatus = (tiles: Tile[], has: boolean) => (has ? [...tiles, STATUS_TILE] : tiles);

const cellStyle = (at: Omit<Placed, 'tile'>): React.CSSProperties => ({
  gridColumn: `${at.x + 1} / span ${at.w}`,
  gridRow: `${at.y + 1} / span ${at.h}`,
});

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
 * One config page in play mode, auto-fit: tiles keep the editor's reading order but are
 * re-flowed into the column count that gives the biggest buttons for the current screen
 * shape, so there is never empty space. Rotating the phone re-computes the layout.
 * The editor (GridEditor) still shows and edits the exact grid positions.
 */
export function Grid({
  page,
  disabled = false,
  status,
  onReorder,
  onNavigate,
}: {
  page: Page;
  disabled?: boolean;
  /** Long-press a tile and drag it onto another to reorder; called with the new page. */
  onReorder?: (page: Page) => void;
  /** A `flow.page` button was pressed; true when the switch happened. */
  onNavigate?: (target: PageTarget) => boolean;
  /**
   * Renders the built-in status cell (settings, connection, focused app). It takes a 2×1 cell
   * cell after the page's tiles and stays usable while the buttons are disabled.
   */
  status?: (style: React.CSSProperties) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const size = useInnerSize(ref);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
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

  const hasStatus = !!status;
  // The layout before the drag: drop targets are found here, so the live shuffle below
  // never moves the target out from under the finger.
  const base = useMemo(
    () => autoFit(withStatus(page.tiles, hasStatus), size.w, size.h, GAP),
    [page.tiles, size, hasStatus],
  );
  const preview = useMemo(
    () => (activeId && overId ? moveInOrder(page, activeId, overId) : null),
    [page, activeId, overId],
  );
  const fit = useMemo(
    () => (preview ? autoFit(withStatus(preview.tiles, hasStatus), size.w, size.h, GAP) : base),
    [preview, base, size, hasStatus],
  );
  const active = activeId ? page.tiles.find((t) => t.id === activeId) : undefined;

  /** The tile (in the pre-drag layout) under the pointer, if any. */
  const tileAt = (px: number, py: number): string | null => {
    const el = ref.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const col = Math.floor((px - r.left - PAD) / ((size.w + GAP) / base.cols));
    const row = Math.floor((py - r.top - PAD) / ((size.h + GAP) / base.rows));
    const hit = base.placed.find(
      (p) => col >= p.x && col < p.x + p.w && row >= p.y && row < p.y + p.h,
    );
    return hit && hit.tile.id !== STATUS_TILE.id ? hit.tile.id : null;
  };

  const onDragMove = (e: DragMoveEvent) => {
    const ev = e.activatorEvent as PointerEvent | TouchEvent;
    const start = 'touches' in ev ? ev.touches[0] : ev;
    if (!start) return;
    const id = tileAt(start.clientX + e.delta.x, start.clientY + e.delta.y);
    // Off any tile (a gap, the status cell): keep the last target so the preview holds.
    if (id) setOverId(id === activeId ? null : id);
  };

  const end = (commit: boolean) => {
    dragging = false;
    draggingHere.current = false;
    if (commit && preview) onReorder?.(preview);
    setActiveId(null);
    setOverId(null);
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
          gridTemplateColumns: `repeat(${fit.cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${fit.rows}, minmax(0, 1fr))`,
        }}
        onClickCapture={(e) => {
          if (suppressClick.current) e.stopPropagation();
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {fit.placed.map(({ tile, ...at }) =>
          tile.id === STATUS_TILE.id ? (
            <div key={tile.id} className="contents">
              {status?.(cellStyle(at))}
            </div>
          ) : (
            <Button
              key={tile.id}
              tile={tile}
              at={at}
              disabled={disabled}
              reorder={reorder}
              lifted={tile.id === activeId}
              onNavigate={onNavigate}
            />
          ),
        )}
      </div>
      <DragOverlay dropAnimation={null}>
        {active && (
          <div
            className={`flex h-full w-full scale-105 flex-col items-center justify-center gap-2 rounded-3xl shadow-2xl ${tileSurface(active).text}`}
            style={tileSurface(active).style}
          >
            <Face tile={active} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
