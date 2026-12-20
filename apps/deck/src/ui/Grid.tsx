import { useState } from 'react';
import { socket } from '../net/socket';
import * as haptics from '../device/haptics';
import type { TileDef } from './tiles';

type Flash = 'idle' | 'busy' | 'ok' | 'err';

const FLASH_CLS: Record<Flash, string> = {
  idle: 'bg-slate-800',
  busy: 'bg-slate-700',
  ok: 'bg-emerald-600',
  err: 'bg-rose-600',
};

function Button({ tile, disabled }: { tile: TileDef; disabled: boolean }) {
  const [flash, setFlash] = useState<Flash>('idle');
  const Icon = tile.icon;

  const press = async () => {
    haptics.tap();
    setFlash('busy');
    let ok: boolean;
    try {
      ok = (await socket.invoke(tile.action.connector, tile.action.params)).ok;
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
      disabled={disabled}
      className={`flex aspect-square flex-col items-center justify-center gap-2 rounded-2xl transition-colors duration-150 active:scale-95 disabled:opacity-40 ${FLASH_CLS[flash]}`}
    >
      <Icon className="h-10 w-10" />
      <span className="text-sm font-medium">{tile.label}</span>
    </button>
  );
}

export function Grid({
  tiles,
  cols = 3,
  disabled = false,
}: {
  tiles: TileDef[];
  cols?: number;
  disabled?: boolean;
}) {
  return (
    <div
      className="grid gap-3 p-3"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {tiles.map((t) => (
        <Button key={t.id} tile={t} disabled={disabled} />
      ))}
    </div>
  );
}
