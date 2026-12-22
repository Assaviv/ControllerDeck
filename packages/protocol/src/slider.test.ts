import { describe, expect, it } from 'vitest';
import {
  ClientMessage,
  ServerMessage,
  SliderProps,
  TILE_TYPES,
  sliderStateKey,
  stateValueSchema,
  StateKey,
} from './index.js';

describe('slider props', () => {
  it('fills in defaults and is strict', () => {
    expect(SliderProps.parse({})).toEqual({
      target: 'volume',
      orientation: 'vertical',
      style: 'bar',
    });
    expect(
      SliderProps.safeParse({ target: 'scroll', orientation: 'horizontal', style: 'dial' }).success,
    ).toBe(true);
    expect(SliderProps.safeParse({ target: 'fan-speed' }).success).toBe(false);
    expect(SliderProps.safeParse({ target: 'volume', command: 'rm' }).success).toBe(false);
    expect(TILE_TYPES.slider.propsSchema).toBe(SliderProps);
  });

  it('maps each target to its state key (scroll has none)', () => {
    expect(sliderStateKey('volume')).toBe('volume');
    expect(sliderStateKey('brightness')).toBe('system.brightness');
    expect(sliderStateKey('seek')).toBe('media.position');
    expect(sliderStateKey('scroll')).toBeNull();
  });
});

describe('slider.set', () => {
  const ok = (m: unknown) => ClientMessage.safeParse(m).success;
  it('takes a tile id and a value in 0..1', () => {
    expect(ok({ type: 'slider.set', tileId: 't1', value: 0 })).toBe(true);
    expect(ok({ type: 'slider.set', tileId: 't1', value: 0.42 })).toBe(true);
    expect(ok({ type: 'slider.set', tileId: 't1', value: 1 })).toBe(true);
  });
  it('rejects out-of-range values, missing ids and extra fields (no target from the phone)', () => {
    expect(ok({ type: 'slider.set', tileId: 't1', value: 1.01 })).toBe(false);
    expect(ok({ type: 'slider.set', tileId: 't1', value: -0.1 })).toBe(false);
    expect(ok({ type: 'slider.set', tileId: 't1', value: Number.NaN })).toBe(false);
    expect(ok({ type: 'slider.set', tileId: '', value: 0.5 })).toBe(false);
    expect(ok({ type: 'slider.set', value: 0.5 })).toBe(false);
    expect(ok({ type: 'slider.set', tileId: 't1', value: 0.5, target: 'volume' })).toBe(false);
  });
  it('slider.error is a server message', () => {
    expect(
      ServerMessage.safeParse({ type: 'slider.error', tileId: 't1', error: 'unknown_tile' })
        .success,
    ).toBe(true);
  });
});

describe('slider state keys', () => {
  it('brightness and media position are subscribable with their own values', () => {
    expect(StateKey.safeParse('system.brightness').success).toBe(true);
    expect(StateKey.safeParse('media.position').success).toBe(true);
    const b = stateValueSchema('system.brightness');
    expect(b.safeParse({ percent: 40 }).success).toBe(true);
    expect(b.safeParse(null).success).toBe(true);
    expect(b.safeParse({ percent: 101 }).success).toBe(false);
    const p = stateValueSchema('media.position');
    expect(p.safeParse({ positionSec: 12.5, lengthSec: 200 }).success).toBe(true);
    expect(p.safeParse(null).success).toBe(true);
    expect(p.safeParse({ positionSec: -1, lengthSec: 200 }).success).toBe(false);
  });
});
