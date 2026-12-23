import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cpuPercent, cpuProvider, memProvider, parseMeminfo, parseProcStat } from './stats.js';

const STAT = (user: number, idle: number) =>
  `cpu  ${user} 0 0 ${idle} 0 0 0 0 0 0\ncpu0 1 2 3 4 5 6 7 8 0 0\nintr 123\n`;

const MEMINFO = `MemTotal:       16000000 kB
MemFree:         2000000 kB
MemAvailable:    8000000 kB
Buffers:          100000 kB
`;

describe('/proc parsers', () => {
  it('reads the aggregate cpu line', () => {
    expect(parseProcStat('cpu  10 2 3 100 5 1 1 0 7 7\n')).toEqual({ idle: 105, total: 122 });
    expect(parseProcStat('nothing here')).toBeNull();
  });

  it('computes a busy percentage between two samples', () => {
    expect(cpuPercent({ idle: 100, total: 200 }, { idle: 150, total: 300 })).toEqual({
      percent: 50,
    });
    expect(cpuPercent({ idle: 1, total: 2 }, { idle: 1, total: 2 })).toBeNull();
  });

  it('reads used and total memory', () => {
    expect(parseMeminfo(MEMINFO)).toEqual({
      totalBytes: 16000000 * 1024,
      usedBytes: Math.round((8000000 * 1024) / 2 ** 20) * 2 ** 20,
    });
    expect(parseMeminfo('MemTotal: 1 kB\n')).toBeNull();
  });
});

describe('sys providers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('emits CPU from the second sample on, every 2s, and stops reading on stop', async () => {
    const samples = [STAT(0, 0), STAT(50, 50), STAT(50, 150)];
    const readText = vi.fn(async () => samples.shift() ?? STAT(50, 150));
    const p = cpuProvider(readText);
    const emit = vi.fn();
    p.start('sys.cpu', emit);
    await vi.advanceTimersByTimeAsync(0);
    expect(readText).toHaveBeenCalledWith('/proc/stat');
    expect(emit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(emit).toHaveBeenLastCalledWith({ percent: 50 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(emit).toHaveBeenLastCalledWith({ percent: 0 });

    p.stop('sys.cpu');
    const calls = readText.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(readText.mock.calls.length).toBe(calls);
  });

  it('emits memory right away', async () => {
    const readText = vi.fn(async () => MEMINFO);
    const p = memProvider(readText);
    const emit = vi.fn();
    p.start('sys.mem', emit);
    await vi.advanceTimersByTimeAsync(0);
    expect(readText).toHaveBeenCalledWith('/proc/meminfo');
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ totalBytes: 16000000 * 1024 }));
    p.stop('sys.mem');
  });
});
