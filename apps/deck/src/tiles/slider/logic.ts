import {
  SCROLL_CENTRE,
  SliderProps,
  type MediaPositionValue,
  type SliderTarget,
  type Tile,
  type VolumeValue,
  type BrightnessValue,
} from '@controllerdeck/protocol';

// Pure helpers for the slider tile (05/04): props, what the live value means on the track,
// and how a finger's movement changes the value.

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** The tile's props, or the defaults while they are invalid (never throws). */
export function readSliderProps(tile: Pick<Tile, 'props'>): SliderProps {
  const r = SliderProps.safeParse(tile.props);
  return r.success ? r.data : SliderProps.parse({});
}

export const TARGET_NAMES: Record<SliderTarget, string> = {
  volume: 'Volume',
  brightness: 'Brightness',
  seek: 'Seek',
  scroll: 'Scroll',
};

/** Where the PC's value puts the thumb (0..1), or null when there is nothing to show. */
export function fractionOf(target: SliderTarget, v: unknown): number | null {
  if (target === 'scroll') return SCROLL_CENTRE;
  if (v === undefined || v === null) return null;
  if (target === 'volume') return clamp01((v as VolumeValue).percent / 100);
  if (target === 'brightness') return clamp01((v as NonNullable<BrightnessValue>).percent / 100);
  const m = v as NonNullable<MediaPositionValue>;
  return m.lengthSec > 0 ? clamp01(m.positionSec / m.lengthSec) : null;
}

const mmss = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * The readout beside the track. `local` is the dragged value (shown instead of the PC's
 * while the finger is down), `v` the state key's value (undefined = no data).
 */
export function valueText(target: SliderTarget, v: unknown, local: number | null): string {
  if (target === 'scroll') return '';
  if (target === 'seek') {
    const m = v as MediaPositionValue | undefined;
    if (m === undefined) return '—';
    if (m === null) return 'Nothing playing';
    if (m.lengthSec <= 0) return 'Live';
    const pos = local === null ? m.positionSec : local * m.lengthSec;
    return `${mmss(pos)} / ${mmss(m.lengthSec)}`;
  }
  if (local !== null) return `${Math.round(local * 100)}%`;
  if (v === undefined) return '—';
  if (v === null) return target === 'brightness' ? 'No backlight' : '—';
  if (target === 'volume' && (v as VolumeValue).muted) return 'Muted';
  return `${Math.round((v as { percent: number }).percent)}%`;
}

/** Which 10% band a value is in (0..10); a change means a haptic tick. */
export const band = (v: number) => Math.min(10, Math.floor(clamp01(v) * 10 + 1e-9));

/** Degrees of a dial's travel (a gap at the bottom). */
export const DIAL_SWEEP = 270;

/** Angle of a point around a centre: 0 at the top, clockwise positive (radians). */
export const angleAt = (x: number, y: number, cx: number, cy: number) => Math.atan2(x - cx, cy - y);

/** Change from angle `a` to `b`, the short way round (radians, -π..π). */
export function angleDelta(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/**
 * A bar's value after the finger moved (dx, dy) px from where it went down: relative, so a
 * tap never jumps the volume. Up and right raise it.
 */
export function barValue(
  start: number,
  dx: number,
  dy: number,
  length: number,
  orientation: 'vertical' | 'horizontal',
): number {
  const len = Math.max(1, length);
  return clamp01(start + (orientation === 'vertical' ? -dy : dx) / len);
}
