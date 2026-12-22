import { useRef, useState, type CSSProperties } from 'react';
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
  type Modifier,
} from '@dnd-kit/core';
import { restrictToWindowEdges } from '@dnd-kit/modifiers';
import { Plus, Trash2 } from 'lucide-react';
import type { Page, Tile, TilePos } from '@controllerdeck/protocol';
import * as haptics from '../device/haptics';
import { tileSurface } from '../ui/colors';
import { INERT_LABEL, TileFace } from '../tiles/InertTile';
import { inertReason, tileDef } from '../tiles/registry';
import { fits, removeTile, reorderTile, resizeTile, type Cell } from './layout';

// Same padding and gap as the play grid (`p-3 gap-3`), so tiles don't jump between modes.
const PAD = 12;
const GAP = 12;
const TRASH = 'trash';

type DragKind = 'move' | 'resize';
interface DragData {
  kind: DragKind;
  tileId: string;
}
interface Preview {
  pos: TilePos;
  ok: boolean;
  /** A reorder: where every tile would go (the others shift to make room). */
  layout?: ReadonlyMap<string, TilePos>;
}

const area = (p: TilePos): CSSProperties => ({
  gridColumn: `${p.x + 1} / span ${p.w}`,
  gridRow: `${p.y + 1} / span ${p.h}`,
});

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Where a drag would put the tile, from the pointer delta in px and the cell step. */
function target(tile: Tile, kind: DragKind, page: Page, dx: number, dy: number): TilePos {
  const { cols, rows } = page.grid;
  const { x, y, w, h } = tile.pos;
  if (kind === 'move') {
    return { x: clamp(x + dx, 0, cols - w), y: clamp(y + dy, 0, rows - h), w, h };
  }
  // Never below the add-on's minimum size (a trackpad needs room).
  const min = tileDef(tile.type)?.minSize ?? { w: 1, h: 1 };
  return {
    x,
    y,
    w: clamp(w + dx, Math.min(min.w, w), cols - x),
    h: clamp(h + dy, Math.min(min.h, h), rows - y),
  };
}

function shake(tileId: string) {
  haptics.error();
  const el = document.querySelector<HTMLElement>(`[data-tile-id="${tileId}"]`);
  el?.animate?.(
    [
      { transform: 'translateX(0)' },
      { transform: 'translateX(-8px)' },
      { transform: 'translateX(8px)' },
      { transform: 'translateX(-5px)' },
      { transform: 'translateX(0)' },
    ],
    { duration: 300 },
  );
}

function EditTile(props: {
  tile: Tile;
  /** Shown position while another tile is dragged over this one (home-screen shuffle). */
  at?: TilePos;
  dragging: boolean;
  selected: boolean;
  invalid: boolean;
  enabled: ReadonlySet<string>;
  onOpen: () => void;
}) {
  const { tile, dragging, selected, invalid } = props;
  const inert = inertReason(tile.type, props.enabled);
  const surface = tileSurface(tile);
  const {
    setNodeRef: moveRef,
    attributes: moveAttrs,
    listeners: moveListeners,
    transform: t,
  } = useDraggable({ id: tile.id, data: { kind: 'move', tileId: tile.id } });
  const {
    setNodeRef: resizeRef,
    attributes: resizeAttrs,
    listeners: resizeListeners,
  } = useDraggable({ id: `resize:${tile.id}`, data: { kind: 'resize', tileId: tile.id } });

  return (
    <div
      ref={moveRef}
      data-tile-id={tile.id}
      {...moveAttrs}
      {...moveListeners}
      aria-label={`Tile ${tile.label ?? tile.id}`}
      onClick={props.onOpen}
      style={{
        ...area(props.at ?? tile.pos),
        ...surface.style,
        ...(t ? { transform: `translate3d(${t.x}px, ${t.y}px, 0)` } : {}),
        touchAction: 'manipulation',
      }}
      data-invalid={invalid || undefined}
      className={`relative flex min-h-0 min-w-0 cursor-grab flex-col items-center justify-center gap-2 rounded-3xl ${surface.text} ${
        invalid
          ? 'outline-4 outline-rose-500'
          : selected
            ? 'outline-4 outline-white'
            : 'outline-2 outline-dashed outline-white/50'
      } ${dragging ? 'z-20 opacity-80 shadow-2xl' : 'z-10'}`}
    >
      <TileFace tile={tile} />
      {inert && (
        <span
          data-testid="tile-inert"
          className="absolute top-1 right-1 max-w-[80%] truncate rounded-full bg-slate-950/80 px-2 text-xs font-semibold text-slate-200"
        >
          {INERT_LABEL[inert]}
        </span>
      )}
      {invalid && (
        <span className="absolute top-1 left-1 rounded-full bg-rose-600 px-2 text-xs font-bold text-white">
          !
        </span>
      )}
      <div
        ref={resizeRef}
        {...resizeAttrs}
        {...resizeListeners}
        aria-label={`Resize ${tile.label ?? tile.id}`}
        onClick={(e) => e.stopPropagation()}
        style={{ touchAction: 'none' }}
        className="absolute right-0 bottom-0 h-8 w-8 cursor-se-resize rounded-tl-xl rounded-br-2xl bg-sky-500/80"
      />
    </div>
  );
}

function TrashZone() {
  const { setNodeRef, isOver } = useDroppable({ id: TRASH });
  return (
    <div
      ref={setNodeRef}
      className={`fixed inset-x-3 bottom-3 z-40 flex items-center justify-center gap-2 rounded-2xl border-2 border-dashed py-5 ${
        isOver ? 'border-rose-400 bg-rose-600/80' : 'border-rose-400/60 bg-slate-900/90'
      }`}
    >
      <Trash2 className="h-6 w-6" /> Drop here to delete
    </div>
  );
}

/**
 * Edit-mode grid: drag tiles to move (snaps to cells), drag the corner to resize, drag to the
 * trash to delete, "+" on an empty cell to add. Every change goes through `onChange`.
 */
export function GridEditor(props: {
  page: Page;
  onChange: (page: Page) => void;
  onAdd: (at: Cell) => void;
  /** A tile was tapped; `held`: long-pressed and let go without moving it. */
  onTileMenu: (tile: Tile, held?: boolean) => void;
  /** The tile open in the inspector (highlighted). */
  selectedId?: string | null;
  /** Tiles whose settings are invalid (red outline). */
  invalidIds?: ReadonlySet<string>;
  /** Tile types switched on; tiles of other types get an "Add-on off" badge. */
  enabled: ReadonlySet<string>;
}) {
  const { page, onChange } = props;
  const { cols, rows } = page.grid;
  const gridRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<DragData | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const suppressClick = useRef(false);

  // Long-press to pick a tile up on touch (like a home screen) so a tap or scroll is not a drag; a small move threshold for the mouse.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
  );

  const step = () => {
    const el = gridRef.current;
    if (!el) return { x: 1, y: 1 };
    return {
      x: (el.clientWidth - 2 * PAD + GAP) / cols,
      // scrollHeight: the grid scrolls when rows hit their minimum height (landscape).
      y: (el.scrollHeight - 2 * PAD + GAP) / rows,
    };
  };
  const cells = (dx: number, dy: number) => {
    const s = step();
    return { dx: Math.round(dx / s.x), dy: Math.round(dy / s.y) };
  };

  // Moving tiles jump cell by cell. Resize keeps the raw delta (the handle itself is not
  // translated; the preview outline shows the new size).
  const snap: Modifier = ({ transform, active: a }) => {
    if ((a?.data.current as DragData | undefined)?.kind !== 'move') return transform;
    const s = step();
    return {
      ...transform,
      x: Math.round(transform.x / s.x) * s.x,
      y: Math.round(transform.y / s.y) * s.y,
    };
  };

  const dataOf = (e: { active: { data: { current?: unknown } } }) =>
    e.active.data.current as DragData;
  const tileOf = (id: string) => page.tiles.find((t) => t.id === id);

  const onDragStart = (e: DragStartEvent) => {
    haptics.tap();
    setActive(dataOf(e));
  };

  const onDragMove = (e: DragMoveEvent) => {
    const d = dataOf(e);
    const tile = tileOf(d.tileId);
    if (!tile) return;
    if (d.kind === 'move' && e.over?.id === TRASH) return setPreview(null);
    const { dx, dy } = cells(e.delta.x, e.delta.y);
    const pos = target(tile, d.kind, page, dx, dy);
    if (d.kind === 'move' && !fits(page, pos, tile.id)) {
      const next = reorderTile(page, tile.id, pos);
      if (next) {
        const layout = new Map(next.tiles.map((t) => [t.id, t.pos]));
        return setPreview({ pos: layout.get(tile.id)!, ok: true, layout });
      }
    }
    setPreview({ pos, ok: fits(page, pos, tile.id) });
  };

  const end = () => {
    setActive(null);
    setPreview(null);
    // A click can follow the pointer-up of a drag; don't treat it as a tap.
    suppressClick.current = true;
    window.setTimeout(() => (suppressClick.current = false), 0);
  };

  const onDragEnd = (e: DragEndEvent) => {
    const d = dataOf(e);
    const tile = tileOf(d.tileId);
    end();
    if (!tile) return;
    if (d.kind === 'move' && e.over?.id === TRASH) {
      haptics.tap();
      return onChange(removeTile(page, tile.id));
    }
    const { dx, dy } = cells(e.delta.x, e.delta.y);
    if (dx === 0 && dy === 0) {
      // Held still (touch long-press) and released: open the tile menu.
      if (d.kind === 'move') props.onTileMenu(tile, true);
      return;
    }
    const pos = target(tile, d.kind, page, dx, dy);
    const next =
      d.kind === 'move' ? reorderTile(page, tile.id, pos) : resizeTile(page, tile.id, pos.w, pos.h);
    if (next) onChange(next);
    else shake(tile.id);
  };

  // Empty cells get a "+" (hidden while dragging so drops land on a clean grid).
  const covered = new Set<number>();
  for (const t of page.tiles) {
    for (let y = t.pos.y; y < t.pos.y + t.pos.h; y++) {
      for (let x = t.pos.x; x < t.pos.x + t.pos.w; x++) covered.add(y * cols + x);
    }
  }
  const empty: Cell[] = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) if (!covered.has(y * cols + x)) empty.push({ x, y });
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      modifiers={[snap, restrictToWindowEdges]}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
      onDragCancel={end}
    >
      <div
        ref={gridRef}
        data-testid="grid-editor"
        className="grid h-full gap-3 overflow-y-auto overscroll-contain p-3 select-none [-webkit-touch-callout:none]"
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          // Rows never shrink below a tappable height; the grid scrolls instead (landscape).
          gridTemplateRows: `repeat(${rows}, minmax(64px, 1fr))`,
        }}
        onContextMenu={(e) => e.preventDefault()}
        onClickCapture={(e) => {
          if (suppressClick.current) e.stopPropagation();
        }}
      >
        {empty.map((c) => (
          <button
            key={`${c.x},${c.y}`}
            aria-label={`Add tile at column ${c.x + 1}, row ${c.y + 1}`}
            style={area({ ...c, w: 1, h: 1 })}
            className={`flex min-h-0 min-w-0 items-center justify-center rounded-2xl border-2 border-dashed border-slate-700 text-slate-500 ${
              active ? 'invisible' : ''
            }`}
            onClick={() => props.onAdd(c)}
          >
            <Plus className="h-6 w-6" />
          </button>
        ))}
        {preview && (
          <div
            aria-hidden
            style={area(preview.pos)}
            className={`pointer-events-none z-0 rounded-2xl border-2 ${
              preview.ok ? 'border-emerald-400 bg-emerald-400/15' : 'border-rose-500 bg-rose-500/20'
            }`}
          />
        )}
        {page.tiles.map((t) => (
          <EditTile
            key={t.id}
            tile={t}
            at={active?.tileId === t.id ? undefined : preview?.layout?.get(t.id)}
            dragging={active?.tileId === t.id}
            selected={props.selectedId === t.id}
            invalid={props.invalidIds?.has(t.id) ?? false}
            enabled={props.enabled}
            onOpen={() => props.onTileMenu(t)}
          />
        ))}
      </div>
      {active?.kind === 'move' && <TrashZone />}
    </DndContext>
  );
}
