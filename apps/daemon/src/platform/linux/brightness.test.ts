import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Runner } from '../../exec.js';
import { BRIGHTNESS_INFO_ARGS, brightnessProvider, parseBrightness } from './brightness.js';
import { POSITION_ARGS, parsePosition, positionProvider } from './position.js';

const enoent = () => Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });

describe('brightness provider', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('parses brightnessctl -m', () => {
    expect(parseBrightness('intel_backlight,backlight,400,40%,1000\n')).toEqual({ percent: 40 });
    expect(parseBrightness('garbage')).toBeNull();
    expect(parseBrightness('x,backlight,1,0%,0')).toBeNull();
  });

  it('polls the backlight every 2s while started, and stops with stop()', async () => {
    const run = vi.fn(async () => ({ stdout: 'amdgpu_bl0,backlight,128,50%,255', exitCode: 0 }));
    const p = brightnessProvider(run as unknown as Runner);
    const emit = vi.fn();
    p.start('system.brightness', emit);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledWith('brightnessctl', BRIGHTNESS_INFO_ARGS, 2000);
    expect(emit).toHaveBeenLastCalledWith({ percent: 50 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(run).toHaveBeenCalledTimes(2);
    p.stop('system.brightness');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('no backlight → null; brightnessctl missing → null once, then no more polling', async () => {
    const fail = vi.fn(async () => {
      throw Object.assign(new Error('exit 1'), { exitCode: 1 });
    });
    const p1 = brightnessProvider(fail as unknown as Runner);
    const e1 = vi.fn();
    p1.start('system.brightness', e1);
    await vi.advanceTimersByTimeAsync(0);
    expect(e1).toHaveBeenLastCalledWith(null);
    p1.stop('system.brightness');

    const missing = vi.fn(async () => {
      throw enoent();
    });
    const p2 = brightnessProvider(missing as unknown as Runner);
    const e2 = vi.fn();
    p2.start('system.brightness', e2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(missing).toHaveBeenCalledTimes(1);
    expect(e2).toHaveBeenCalledWith(null);
    p2.stop('system.brightness');
  });
});

describe('media position provider', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('parses position and length (µs), unknown length = 0', () => {
    expect(parsePosition('12500000\t200000000\n')).toEqual({ positionSec: 12.5, lengthSec: 200 });
    expect(parsePosition('3000000\t\n')).toEqual({ positionSec: 3, lengthSec: 0 });
    expect(parsePosition('\n')).toBeNull();
  });

  it('polls playerctl every second; no player → null', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce({ stdout: '1000000\t10000000', exitCode: 0 })
      .mockRejectedValue(Object.assign(new Error('No players found'), { exitCode: 1 }));
    const p = positionProvider(run as unknown as Runner);
    const emit = vi.fn();
    p.start('media.position', emit);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledWith('playerctl', POSITION_ARGS, 2000);
    expect(emit).toHaveBeenLastCalledWith({ positionSec: 1, lengthSec: 10 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(emit).toHaveBeenLastCalledWith(null);
    p.stop('media.position');
  });
});
