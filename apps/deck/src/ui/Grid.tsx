import { createElement, useState } from 'react';
import type { Page, Tile } from '@controllerdeck/protocol';
import { socket } from '../net/socket';
import * as haptics from '../device/haptics';
import { iconFor } from './icons';
import { isNeutral } from '../state/prompt';
import { isEditing } from '../state/config';
import { outputStore } from '../state/output';
import { invokeTimeoutMs } from '../net/timeouts';

type Flash = 'idle' | 'busy' | 'ok' | 'err';

const FLASH_CLS: Record<Flash, string> = {
  idle: 'bg-slate-800',
  busy: 'bg-slate-700',
  ok: 'bg-emerald-600',
  err: 'bg-rose-600',
};

function Button({ tile, disabled }: { tile: Tile; disabled: boolean }) {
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
        gridColumn: `${tile.pos.x + 1} / span ${tile.pos.w}`,
        gridRow: `${tile.pos.y + 1} / span ${tile.pos.h}`,
        ...(tile.color && flash === 'idle' ? { backgroundColor: tile.color } : {}),
      }}
      className={`flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 rounded-2xl transition-colors duration-150 active:scale-95 disabled:opacity-40 ${FLASH_CLS[flash]}`}
    >
      {icon && createElement(icon, { className: 'h-10 w-10' })}
      {tile.label && <span className="truncate px-1 text-sm font-medium">{tile.label}</span>}
    </button>
  );
}

/** One config page. Tiles sit at their `pos`; empty cells stay empty. */
export function Grid({ page, disabled = false }: { page: Page; disabled?: boolean }) {
  const { cols, rows } = page.grid;
  return (
    <div
      className="grid h-full gap-3 p-3"
      style={{
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
      }}
    >
      {page.tiles.map((t) => (
        <Button key={t.id} tile={t} disabled={disabled} />
      ))}
    </div>
  );
}
