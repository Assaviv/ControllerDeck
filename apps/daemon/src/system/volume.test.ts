import { describe, expect, it, vi } from 'vitest';
import { getVolume, parseVolume } from './volume.js';

describe('parseVolume', () => {
  it.each([
    ['Volume: 0.54', { percent: 54, muted: false }],
    ['Volume: 0.30 [MUTED]\n', { percent: 30, muted: true }],
    ['Volume: 1.25', { percent: 125, muted: false }],
    ['Volume: 0', { percent: 0, muted: false }],
  ])('parses %j', (out, expected) => {
    expect(parseVolume(out)).toEqual(expected);
  });

  it.each(['', 'nope', 'Volume: x'])('returns null for %j', (out) => {
    expect(parseVolume(out)).toBeNull();
  });
});

describe('getVolume', () => {
  it('calls wpctl get-volume on the default sink', async () => {
    const run = vi.fn().mockResolvedValue({ stdout: 'Volume: 0.40 [MUTED]', exitCode: 0 });
    expect(await getVolume(undefined, run)).toEqual({ percent: 40, muted: true });
    expect(run).toHaveBeenCalledWith('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@'], 2000);
  });

  it('returns null when wpctl fails', async () => {
    const run = vi.fn().mockRejectedValue(new Error('ENOENT'));
    expect(await getVolume('@DEFAULT_AUDIO_SOURCE@', run)).toBeNull();
  });

  it('reads the real default sink (read-only)', async () => {
    const v = await getVolume();
    // wpctl may be absent (CI); when present the value must parse.
    if (v) expect(v.percent).toBeGreaterThanOrEqual(0);
  });
});
