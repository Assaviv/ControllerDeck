import { useState } from 'react';
import { socket } from '../../net/socket';
import * as haptics from '../../device/haptics';
import { TileIcon } from '../../ui/icons';
import { tileSurface } from '../../ui/colors';
import { isNeutral } from '../../state/prompt';
import { isEditing } from '../../state/config';
import { outputStore } from '../../state/output';
import { invokeTimeoutMs } from '../../net/timeouts';
import type { PageTarget, TilePreviewProps, TileRenderProps } from '../define';

type Flash = 'idle' | 'busy' | 'ok' | 'err';

/** Feedback classes (index.css). The tile's own colour stays underneath in every state. */
const FLASH_CLS: Record<Flash, string> = {
  idle: '',
  busy: 'deck-flash-busy',
  ok: 'deck-flash-ok',
  err: 'deck-flash-err',
};

/** Icon and label; the caller's box carries the colour (edit grid, inspector, drag ghost). */
export function ButtonFace({ tile, compact }: TilePreviewProps) {
  return compact ? (
    <>
      <TileIcon name={tile.icon} className="h-8 w-8" />
      {tile.label && (
        <span className="max-w-full truncate px-1 text-xs font-semibold">{tile.label}</span>
      )}
    </>
  ) : (
    <>
      <TileIcon name={tile.icon} />
      {tile.label && <span className="truncate px-1 text-sm font-semibold">{tile.label}</span>}
    </>
  );
}

/** Runs the tile's action on tap (`flow.page` switches page right here on the phone). */
export function Button({ tile, host, disabled, onNavigate }: TileRenderProps) {
  // Destructured: the React compiler lint treats an object whose member feeds `ref` as a ref.
  const { attach, attributes, listeners, style, lifted } = host;
  const [flash, setFlash] = useState<Flash>('idle');
  const surface = tileSurface(tile);

  const press = async () => {
    if (isEditing() || !tile.action) return;
    haptics.tap();
    if (tile.action.connector === 'flow.page') {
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
      ref={attach}
      {...attributes}
      {...listeners}
      onClick={press}
      // A tile without an action is not `disabled`, so it can still be long-pressed and moved.
      disabled={disabled}
      aria-disabled={!tile.action || undefined}
      style={{ ...style, ...surface.style, touchAction: 'manipulation' }}
      data-flash={flash}
      data-color={surface.base}
      className={`flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 rounded-3xl transition-[transform,filter] duration-100 active:scale-[0.93] active:brightness-125 disabled:opacity-40 disabled:saturate-50 aria-disabled:opacity-40 aria-disabled:saturate-50 ${surface.text} ${FLASH_CLS[flash]} ${lifted ? 'opacity-30' : ''}`}
    >
      <ButtonFace tile={tile} />
    </button>
  );
}
