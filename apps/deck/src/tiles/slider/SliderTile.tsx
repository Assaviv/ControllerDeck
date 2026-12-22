import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  SCROLL_CENTRE,
  SCROLL_KEEPALIVE_MS,
  sliderStateKey,
  type SliderProps,
  type Tile,
} from '@controllerdeck/protocol';
import { socket } from '../../net/socket';
import * as haptics from '../../device/haptics';
import * as sound from '../../device/sound';
import { isEditing } from '../../state/config';
import { useStateKey } from '../../state/status';
import { tileSurface } from '../../ui/colors';
import { NO_SWIPE_ATTR } from '../../ui/gestures';
import type { TilePreviewProps, TileRenderProps } from '../define';
import {
  DIAL_SWEEP,
  TARGET_NAMES,
  angleAt,
  angleDelta,
  band,
  barValue,
  clamp01,
  fractionOf,
  readSliderProps,
  valueText,
} from './logic';

// The slider tile (05/04). Dragging the track sends `slider.set` at most once per animation
// frame and once more on release; the PC's value (the target's state key) moves the thumb
// otherwise. A drag is relative (a tap never jumps the volume) and never turns the page.
// Held still first, the tile is picked up for reordering instead, like every other tile.

/** After release the dragged value stays up this long, so the PC's next poll can catch up. */
export const HOLD_MS = 1500;

/** Track + readout: shared by the live tile and the static preview. */
function SliderFace(props: {
  tile: Tile;
  p: SliderProps;
  /** 0..1, or null for "no value". */
  fraction: number | null;
  text: string;
  dim?: boolean;
  track?: React.HTMLAttributes<HTMLDivElement> & Record<string, unknown>;
}) {
  const { p, fraction, tile } = props;
  const vertical = p.orientation === 'vertical' && p.style === 'bar';
  const caption = tile.label || TARGET_NAMES[p.target];
  const f = fraction ?? 0;
  const scroll = p.target === 'scroll';
  return (
    <div
      className={`flex h-full w-full min-w-0 flex-col items-center gap-1 p-2 ${props.dim ? 'opacity-60' : ''}`}
    >
      <div className="flex w-full min-w-0 items-baseline justify-between gap-2 px-1 text-xs font-semibold">
        <span className="min-w-0 truncate opacity-80">{caption}</span>
        {props.text && <span className="shrink-0 tabular-nums">{props.text}</span>}
      </div>
      <div
        {...props.track}
        className={`relative flex min-h-0 w-full flex-1 items-center justify-center ${vertical ? 'flex-col' : ''}`}
        style={{ touchAction: 'none' }}
      >
        {p.style === 'dial' ? (
          <Dial fraction={fraction} scroll={scroll} />
        ) : (
          <div
            className={`relative overflow-hidden rounded-xl bg-black/25 ${vertical ? 'h-full w-1/2 min-w-8 max-w-24' : 'h-1/2 min-h-8 max-h-24 w-full'}`}
          >
            {fraction !== null &&
              (scroll ? (
                <span
                  data-testid="slider-thumb"
                  className={`absolute rounded-md bg-current ${vertical ? 'inset-x-1 h-3' : 'inset-y-1 w-3'}`}
                  style={
                    vertical
                      ? { bottom: `calc(${f * 100}% - 6px)` }
                      : { left: `calc(${f * 100}% - 6px)` }
                  }
                />
              ) : (
                <span
                  data-testid="slider-fill"
                  className={`absolute bg-current ${vertical ? 'inset-x-0 bottom-0' : 'inset-y-0 left-0'}`}
                  style={vertical ? { height: `${f * 100}%` } : { width: `${f * 100}%` }}
                />
              ))}
          </div>
        )}
      </div>
    </div>
  );
}

const R = 40;
const C = 2 * Math.PI * R;
const ARC = (C * DIAL_SWEEP) / 360;

/** A 270° arc with the gap at the bottom, filled up to `fraction` (scroll: just a knob). */
function Dial({ fraction, scroll }: { fraction: number | null; scroll: boolean }) {
  const f = fraction ?? 0;
  // The arc starts bottom-left: 90° (SVG's 0 is 3 o'clock) + half the gap.
  const start = 90 + (360 - DIAL_SWEEP) / 2;
  const knob = ((start + f * DIAL_SWEEP) * Math.PI) / 180;
  return (
    <svg viewBox="0 0 100 100" className="aspect-square h-full max-h-full max-w-full">
      <g transform={`rotate(${start} 50 50)`}>
        <circle
          cx="50"
          cy="50"
          r={R}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.25"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${ARC} ${C}`}
        />
        {fraction !== null && !scroll && (
          <circle
            data-testid="slider-fill"
            cx="50"
            cy="50"
            r={R}
            fill="none"
            stroke="currentColor"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={`${ARC * f} ${C}`}
          />
        )}
      </g>
      {fraction !== null && (
        <circle
          data-testid="slider-thumb"
          cx={50 + R * Math.cos(knob)}
          cy={50 + R * Math.sin(knob)}
          r="7"
          fill="currentColor"
        />
      )}
    </svg>
  );
}

/** Static face for the editor, the inspector and the drag ghost. */
export function SliderPreview({ tile }: TilePreviewProps) {
  const p = readSliderProps(tile);
  return (
    <SliderFace
      tile={tile}
      p={p}
      fraction={p.target === 'scroll' ? SCROLL_CENTRE : 0.5}
      text={p.target === 'scroll' ? '' : '—'}
    />
  );
}

interface Drag {
  pointerId: number;
  x: number;
  y: number;
  /** Value when the finger went down. */
  start: number;
  /** Latest value (the rAF callback sends it). */
  value: number;
  /** Last value sent to the PC. */
  sent: number | null;
  band: number;
  /** Dial: the finger's angle at the previous move. */
  angle: number;
  cx: number;
  cy: number;
  length: number;
  raf: number;
  keepalive?: number;
}

/** The live tile. */
export function SliderTile({ tile, host, disabled }: TileRenderProps) {
  // Destructured: the React compiler lint treats an object whose member feeds `ref` as a ref.
  const { attach, attributes, listeners, style, lifted } = host;
  const p = readSliderProps(tile);
  const scroll = p.target === 'scroll';
  const live = useStateKey(sliderStateKey(p.target));
  /** The dragged value: shown while the finger is down (and briefly after), else null. */
  const [local, setLocal] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const drag = useRef<Drag | null>(null);
  const hold = useRef<number | undefined>(undefined);
  const surface = tileSurface(tile);

  // The PC refused or failed a set: buzz and flash once (the daemon sends ≤1 per second).
  useEffect(
    () =>
      socket.onMessage((m) => {
        if (m.type !== 'slider.error' || m.tileId !== tile.id) return;
        haptics.error();
        sound.error();
        setFailed(true);
        window.setTimeout(() => setFailed(false), 600);
      }),
    [tile.id],
  );

  // Unmounting mid-drag (page or profile change): stop timers, and let a scroll go.
  useEffect(
    () => () => {
      const d = drag.current;
      if (d) {
        cancelAnimationFrame(d.raf);
        window.clearInterval(d.keepalive);
        if (scroll) socket.send({ type: 'slider.set', tileId: tile.id, value: SCROLL_CENTRE });
      }
      window.clearTimeout(hold.current);
    },
    [scroll, tile.id],
  );

  // Held still: the tile was picked up, so this is a move and not a slider drag. Undo what a
  // slight movement before that may have sent.
  useEffect(() => {
    const d = drag.current;
    if (!lifted || !d) return;
    drag.current = null;
    cancelAnimationFrame(d.raf);
    window.clearInterval(d.keepalive);
    if (d.sent !== null && d.sent !== d.start)
      socket.send({ type: 'slider.set', tileId: tile.id, value: d.start });
    setLocal(null);
  }, [lifted, tile.id]);

  const send = (value: number) =>
    socket.send({ type: 'slider.set', tileId: tile.id, value: Math.round(value * 1e4) / 1e4 });

  const frame = () => {
    const d = drag.current;
    if (!d) return;
    d.raf = 0;
    setLocal(d.value);
    if (d.value === d.sent) return;
    // Slow connection: look again next frame, and send only the value it has by then.
    if (socket.congested) d.raf = requestAnimationFrame(frame);
    else {
      d.sent = d.value;
      send(d.value);
    }
  };

  const move = (d: Drag, x: number, y: number) => {
    let v: number;
    if (p.style === 'dial') {
      const a = angleAt(x, y, d.cx, d.cy);
      v = clamp01(d.value + angleDelta(d.angle, a) / ((DIAL_SWEEP * Math.PI) / 180));
      d.angle = a;
    } else {
      v = barValue(d.start, x - d.x, y - d.y, d.length, p.orientation);
    }
    if (v === d.value) return;
    d.value = v;
    const b = band(v);
    if (b !== d.band) {
      d.band = b;
      haptics.detent();
    }
    if (!d.raf) d.raf = requestAnimationFrame(frame);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || isEditing() || !e.isPrimary || drag.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    const start = scroll ? SCROLL_CENTRE : (local ?? fractionOf(p.target, live) ?? 0);
    window.clearTimeout(hold.current);
    drag.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      start,
      value: start,
      sent: null,
      band: band(start),
      angle: angleAt(e.clientX, e.clientY, r.left + r.width / 2, r.top + r.height / 2),
      cx: r.left + r.width / 2,
      cy: r.top + r.height / 2,
      length: p.orientation === 'vertical' ? r.height : r.width,
      raf: 0,
    };
    setLocal(start);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // the pointer is already gone: up/cancel end the drag
    }
    if (scroll) {
      const d = drag.current;
      // Held still off-centre, the PC still needs to hear we're here (see SCROLL_KEEPALIVE_MS).
      d.keepalive = window.setInterval(() => {
        if (d.value !== SCROLL_CENTRE) send(d.value);
      }, SCROLL_KEEPALIVE_MS);
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d && e.pointerId === d.pointerId) move(d, e.clientX, e.clientY);
  };

  const end = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    drag.current = null;
    cancelAnimationFrame(d.raf);
    window.clearInterval(d.keepalive);
    // Scroll springs back to the centre (which stops it); the rest send where they ended.
    const final = scroll ? SCROLL_CENTRE : d.value;
    send(final);
    if (scroll) {
      setLocal(null);
      return;
    }
    setLocal(final);
    hold.current = window.setTimeout(() => setLocal(null), HOLD_MS);
  };

  const fraction = local ?? fractionOf(p.target, live);
  const text = valueText(p.target, live, local);
  const muted = p.target === 'volume' && (live as { muted?: boolean } | undefined)?.muted;

  return (
    <div
      ref={attach}
      {...attributes}
      {...listeners}
      // Not a button: the track below takes the drags.
      role="group"
      aria-label={tile.label || TARGET_NAMES[p.target]}
      style={{ ...style, ...surface.style }}
      data-tile={tile.id}
      data-color={surface.base}
      data-flash={failed ? 'err' : 'idle'}
      className={`flex min-h-0 min-w-0 overflow-hidden rounded-3xl ${surface.text} ${disabled ? 'opacity-40 saturate-50' : ''} ${failed ? 'deck-flash-err' : ''} ${lifted ? 'opacity-30' : ''}`}
    >
      <SliderFace
        tile={tile}
        p={p}
        fraction={fraction}
        text={text}
        dim={!!muted && local === null}
        track={{
          role: 'slider',
          'aria-orientation': p.style === 'bar' ? p.orientation : undefined,
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': fraction === null ? undefined : Math.round(fraction * 100),
          'aria-disabled': disabled || undefined,
          [NO_SWIPE_ATTR]: '',
          'data-testid': 'slider-track',
          onPointerDown,
          onPointerMove,
          onPointerUp: end,
          onPointerCancel: end,
          onLostPointerCapture: end,
        }}
      />
    </div>
  );
}
