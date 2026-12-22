import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Runner } from '../../exec.js';
import { parseVolume } from './volume.js';
import { volumeProvider } from './volume-status.js';

describe('volume provider', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('parses wpctl output', () => {
    expect(parseVolume('Volume: 0.45\n')).toEqual({ percent: 45, muted: false });
    expect(parseVolume('Volume: 0.45 [MUTED]\n')).toEqual({ percent: 45, muted: true });
  });

  it('polls wpctl every 2s and clamps boosted volume', async () => {
    const out = ['Volume: 0.30', 'Volume: 2.00 [MUTED]'];
    const run = vi.fn(async () => ({ stdout: out.shift() ?? 'Volume: 0.30', exitCode: 0 }));
    const p = volumeProvider(run as unknown as Runner);
    const emit = vi.fn();
    p.start('volume', emit);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledWith('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@'], 2000);
    expect(emit).toHaveBeenLastCalledWith({ percent: 30, muted: false });
    await vi.advanceTimersByTimeAsync(2000);
    expect(emit).toHaveBeenLastCalledWith({ percent: 150, muted: true });
    p.stop('volume');
  });

  it('stops polling quietly when wpctl is missing', async () => {
    const run = vi.fn(async () => {
      throw Object.assign(new Error('spawn wpctl ENOENT'), { code: 'ENOENT' });
    });
    const log = { warn: vi.fn() };
    const p = volumeProvider(run as unknown as Runner, log);
    const emit = vi.fn();
    p.start('volume', emit);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalled();
    p.stop('volume');
  });

  it('keeps polling after a transient failure', async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('boom'), { exitCode: 1 }))
      .mockResolvedValue({ stdout: 'Volume: 0.50', exitCode: 0 });
    const p = volumeProvider(run as unknown as Runner);
    const emit = vi.fn();
    p.start('volume', emit);
    await vi.advanceTimersByTimeAsync(2000);
    expect(emit).toHaveBeenCalledWith({ percent: 50, muted: false });
    p.stop('volume');
  });
});
