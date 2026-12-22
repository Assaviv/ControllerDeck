import { z } from 'zod';
import type { StateKey } from './status.js';

// Sliders and dials (05/04). A slider tile drives one continuous PC setting. The phone only
// sends `{tileId, value}`: the daemon reads the target from its own saved config (like an
// invoke by tileId), so a phone can't point a slider at anything the config doesn't name.

export const SLIDER_TARGETS = ['volume', 'brightness', 'seek', 'scroll'] as const;
export type SliderTarget = (typeof SLIDER_TARGETS)[number];

export const SLIDER_ORIENTATIONS = ['vertical', 'horizontal'] as const;
export type SliderOrientation = (typeof SLIDER_ORIENTATIONS)[number];

export const SLIDER_STYLES = ['bar', 'dial'] as const;
export type SliderStyle = (typeof SLIDER_STYLES)[number];

/** `Tile.props` of a `slider` tile. */
export const SliderProps = z.strictObject({
  target: z.enum(SLIDER_TARGETS).default('volume'),
  orientation: z.enum(SLIDER_ORIENTATIONS).default('vertical'),
  style: z.enum(SLIDER_STYLES).default('bar'),
});
export type SliderProps = z.infer<typeof SliderProps>;

/** Scroll is a spring-back control: 0.5 is "still", the ends are full speed. */
export const SCROLL_CENTRE = 0.5;
/**
 * While a scroll slider is held off-centre the deck re-sends its value this often, and the
 * daemon stops scrolling when nothing arrived for a few times as long: a phone that drops
 * off the network mid-scroll can't leave the PC scrolling.
 */
export const SCROLL_KEEPALIVE_MS = 500;

/** The state key holding a target's current value; scroll has none (it is relative). */
export function sliderStateKey(target: SliderTarget): StateKey | null {
  switch (target) {
    case 'volume':
      return 'volume';
    case 'brightness':
      return 'system.brightness';
    case 'seek':
      return 'media.position';
    case 'scroll':
      return null;
  }
}

const tileId = z.string().min(1).max(64);

/**
 * C→S: move the slider tile `tileId` to `value` (0..1). Sent at most once per animation
 * frame while dragging, plus the final value on release. No reply on success: the new value
 * comes back through the target's state key. The daemon keeps one pending value per tile
 * (the latest wins while a set is still running), so a fast drag never builds a backlog.
 */
export const SliderSet = z.strictObject({
  type: z.literal('slider.set'),
  tileId,
  value: z.number().min(0).max(1),
});

/**
 * S→C: a `slider.set` failed (`error` is short and phone-visible, e.g. `unknown_tile`,
 * `not_a_slider`, `addon_off`, `wpctl is not installed`). At most one per tile per second.
 */
export const SliderError = z.strictObject({
  type: z.literal('slider.error'),
  tileId,
  error: z.string().max(200),
});

export type SliderSet = z.infer<typeof SliderSet>;
export type SliderError = z.infer<typeof SliderError>;
