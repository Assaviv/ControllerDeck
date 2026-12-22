import { readFile } from 'node:fs/promises';
import type { CpuValue, MemValue } from '@controllerdeck/protocol';
import { pollProvider, SKIP } from '../../status/poll.js';

export type ReadText = (path: string) => Promise<string>;
const defaultReadText: ReadText = (path) => readFile(path, 'utf8');

export interface CpuSample {
  idle: number;
  total: number;
}

/** The aggregate `cpu` line of /proc/stat. Idle counts iowait too, like `top`. */
export function parseProcStat(text: string): CpuSample | null {
  const line = text.split('\n').find((l) => /^cpu\s/.test(l));
  if (!line) return null;
  const n = line.trim().split(/\s+/).slice(1).map(Number);
  if (n.length < 4 || n.some((x) => !Number.isFinite(x))) return null;
  // user nice system idle iowait irq softirq steal [guest guest_nice]: guest time is
  // already inside user/nice, so only the first 8 fields add up to the total.
  const fields = n.slice(0, 8);
  const total = fields.reduce((a, b) => a + b, 0);
  const idle = (n[3] ?? 0) + (n[4] ?? 0);
  return { idle, total };
}

export function cpuPercent(prev: CpuSample, next: CpuSample): CpuValue | null {
  const total = next.total - prev.total;
  if (total <= 0) return null;
  const busy = total - (next.idle - prev.idle);
  return { percent: Math.min(100, Math.max(0, Math.round((busy / total) * 100))) };
}

/** Used = MemTotal − MemAvailable, rounded to 1 MiB so tiny churn doesn't send a patch. */
export function parseMeminfo(text: string): MemValue | null {
  const kb = (name: string) => {
    const m = new RegExp(`^${name}:\\s+(\\d+)\\s*kB`, 'm').exec(text);
    return m ? Number(m[1]) * 1024 : null;
  };
  const total = kb('MemTotal');
  const available = kb('MemAvailable');
  if (total === null || available === null) return null;
  const MiB = 1024 * 1024;
  const used = Math.round(Math.max(0, total - available) / MiB) * MiB;
  return { usedBytes: used, totalBytes: total };
}

export function cpuProvider(readText: ReadText = defaultReadText, intervalMs = 2000) {
  return pollProvider({
    matches: (k) => k === 'sys.cpu',
    intervalMs,
    makeRead: () => {
      let prev: CpuSample | null = null;
      return async () => {
        const sample = parseProcStat(await readText('/proc/stat'));
        if (!sample) return SKIP;
        const value = prev ? cpuPercent(prev, sample) : null;
        prev = sample;
        // The first round only takes the baseline sample.
        return value ?? SKIP;
      };
    },
  });
}

export function memProvider(readText: ReadText = defaultReadText, intervalMs = 2000) {
  return pollProvider({
    matches: (k) => k === 'sys.mem',
    intervalMs,
    makeRead: () => async () => parseMeminfo(await readText('/proc/meminfo')) ?? SKIP,
  });
}
