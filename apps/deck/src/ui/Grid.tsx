import { createElement, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Page, Tile } from '@controllerdeck/protocol';
import { socket } from '../net/socket';
import * as haptics from '../device/haptics';
import { iconFor } from './icons';
import { isNeutral } from '../state/prompt';
import { isEditing } from '../state/config';
import { outputStore } from '../state/output';
import { invokeTimeoutMs } from '../net/timeouts';
import { autoFit, type Placed } from './autofit';

type Flash = 'idle' | 'busy' | 'ok' | 'err';

const FLASH_CLS: Record<Flash, string> = {
  idle: 'bg-slate-800',
  busy: 'bg-slate-700',
  ok: 'bg-emerald-600',
  err: 'bg-rose-600',
};

function Button({
  tile,
  at,
  disabled,
}: {
  tile: Tile;
  at: Omit<Placed, 'tile'>;
  disabled: boolean;
}) {
  const [flash, setFlash] = useState<Flash>('idle');
  const icon = iconFor(tile.icon);

  const press = async () => {
    if (isEditing()) return;
    haptics.tap();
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
      onClick={press}
      disabled={disabled || !tile.action}
      style={{
        gridColumn: `${at.x + 1} / span ${at.w}`,
        gridRow: `${at.y + 1} / span ${at.h}`,
        ...(tile.color && flash === 'idle' ? { backgroundColor: tile.color } : {}),
      }}
      className={`flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 rounded-2xl transition-colors duration-150 active:scale-95 disabled:opacity-40 ${FLASH_CLS[flash]}`}
    >
      {icon && createElement(icon, { className: 'h-10 w-10' })}
      {tile.label && <span className="truncate px-1 text-sm font-medium">{tile.label}</span>}
    </button>
  );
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
 * One config page in play mode, auto-fit: tiles keep the editor's reading order but are
 * re-flowed into the column count that gives the biggest buttons for the current screen
 * shape, so there is never empty space. Rotating the phone re-computes the layout.
 * The editor (GridEditor) still shows and edits the exact grid positions.
 */
export function Grid({ page, disabled = false }: { page: Page; disabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const size = useInnerSize(ref);
  const fit = useMemo(() => autoFit(page.tiles, size.w, size.h, GAP), [page.tiles, size]);
  return (
    <div
      ref={ref}
      className="grid h-full gap-3 p-3"
      style={{
        gridTemplateColumns: `repeat(${fit.cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${fit.rows}, minmax(0, 1fr))`,
      }}
    >
      {fit.placed.map(({ tile, ...at }) => (
        <Button key={tile.id} tile={tile} at={at} disabled={disabled} />
      ))}
    </div>
  );
}
