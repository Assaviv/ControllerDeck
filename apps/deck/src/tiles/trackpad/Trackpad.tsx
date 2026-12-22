import { useEffect, useState, type PointerEvent } from 'react';
import { TrackpadProps, type Tile } from '@controllerdeck/protocol';
import { socket } from '../../net/socket';
import * as haptics from '../../device/haptics';
import { isEditing } from '../../state/config';
import { tileSurface } from '../../ui/colors';
import { TileIcon } from '../../ui/icons';
import type { TilePreviewProps, TileRenderProps } from '../define';
import { TrackpadGestures } from './gestures';

/** The tile's settings, or the defaults while they don't parse. */
export function trackpadProps(tile: Pick<Tile, 'props'>): TrackpadProps {
  const r = TrackpadProps.safeParse(tile.props);
  return r.success ? r.data : TrackpadProps.parse({});
}

/** How long a "PC can't take input" note stays up (ms). */
const HINT_MS = 4000;

/** Icon and label; the caller's box carries the colour (edit grid, inspector, drag ghost). */
export function TrackpadPreview({ tile, compact }: TilePreviewProps) {
  return (
    <>
      <TileIcon name={tile.icon || 'mouse-pointer'} className={compact ? 'h-8 w-8' : undefined} />
      <span className={`truncate px-1 font-semibold ${compact ? 'text-xs' : 'text-sm'}`}>
        {tile.label || 'Trackpad'}
      </span>
    </>
  );
}

/**
 * A touch surface that drives the PC's pointer. Its own drags never reach the page swipe
 * (`data-no-swipe`) and it has no long-press reorder: long-press is drag lock here. The
 * strip on top is the handle for moving the tile (long-press it, like any tile).
 */
export function Trackpad({ tile, host, disabled }: TileRenderProps) {
  // Destructured: the React compiler lint treats an object whose member feeds `ref` as a ref.
  const { attach, attributes, listeners, style, lifted } = host;
  const surface = tileSurface(tile);
  const { sensitivity, acceleration, naturalScroll } = trackpadProps(tile);
  const [locked, setLocked] = useState(false);
  const [gestures] = useState(
    () =>
      new TrackpadGestures({
        send: (m) => socket.send(m),
        congested: () => socket.congested,
        tick: haptics.tap,
        onLock: setLocked,
      }),
  );
  const [hint, setHint] = useState<string | null>(null);

  useEffect(() => {
    gestures.configure({ sensitivity, acceleration, naturalScroll });
  }, [gestures, sensitivity, acceleration, naturalScroll]);

  // Offline or unmounted (page or profile change, edit mode): let go of a held button.
  useEffect(() => {
    if (disabled) gestures.reset();
    return () => gestures.reset();
  }, [gestures, disabled]);

  // The PC says it can't deliver input (ydotoold not running): say so on the pad.
  useEffect(() => {
    let timer: number | undefined;
    const off = socket.onMessage((m) => {
      if (m.type !== 'error' || (m.code !== 'input_unavailable' && m.code !== 'input_failed'))
        return;
      setHint(m.message || 'The PC can’t take input right now');
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHint(null), HINT_MS);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, []);

  const live = (e: PointerEvent) => !disabled && !isEditing() && e.button <= 0;

  return (
    <div
      ref={attach}
      style={{ ...style, ...surface.style }}
      data-color={surface.base}
      data-tile={tile.id}
      className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-3xl ${surface.text} ${disabled ? 'opacity-40 saturate-50' : ''} ${lifted ? 'opacity-30' : ''}`}
    >
      <div
        {...attributes}
        {...listeners}
        aria-label={`${tile.label || 'Trackpad'} (long-press to move)`}
        style={{ touchAction: 'manipulation' }}
        className="flex min-w-0 shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs font-semibold opacity-80"
      >
        <TileIcon name={tile.icon || 'mouse-pointer'} className="h-4 w-4 shrink-0" />
        <span className="truncate">{hint ?? (tile.label || 'Trackpad')}</span>
        {locked && (
          <span className="ml-auto shrink-0 rounded-full bg-white/25 px-2 py-0.5">Holding</span>
        )}
      </div>
      <div
        // NO_SWIPE: PageDeck leaves drags that start here alone.
        data-no-swipe=""
        data-testid="trackpad-surface"
        role="application"
        aria-label="Trackpad surface"
        aria-disabled={disabled || undefined}
        // The pad handles every touch itself: no browser panning, zooming or long-press menu.
        style={{ touchAction: 'none', WebkitTouchCallout: 'none', userSelect: 'none' }}
        className="mx-1.5 mb-1.5 min-h-0 flex-1 rounded-2xl bg-black/20"
        onPointerDown={(e) => {
          if (!live(e)) return;
          try {
            // Keep the finger's moves and release even when it slides off the pad.
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // the pointer is already gone
          }
          gestures.down(e.pointerId, e.clientX, e.clientY);
        }}
        onPointerMove={(e) => gestures.move(e.pointerId, e.clientX, e.clientY)}
        onPointerUp={(e) => gestures.up(e.pointerId)}
        onPointerCancel={(e) => gestures.cancel(e.pointerId)}
        onContextMenu={(e) => e.preventDefault()}
      />
    </div>
  );
}
