import { need, type Platform } from '../platform/platform.js';

// Absolute setters for the slider targets (05/04). Each takes 0..1.

export type AbsoluteTarget = 'volume' | 'brightness' | 'seek';
export type Setter = (value: number) => Promise<void>;

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const pct = (v: number) => Math.round(clamp(v) * 100);

export function absoluteSetters(platform: Platform): Record<AbsoluteTarget, Setter> {
  return {
    // value 1 = 100%, never boosted past it.
    volume: async (v) => need(platform.audio).setVolume(pct(v)),
    // Never 0%: on many laptops that switches the backlight off and the screen goes black.
    brightness: async (v) => need(platform.brightness).setLevel(Math.max(1, pct(v))),
    seek: async (v) => need(platform.media).seek(clamp(v)),
  };
}
