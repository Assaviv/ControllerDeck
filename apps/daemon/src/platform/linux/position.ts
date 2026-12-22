import { run as defaultRun, type Runner } from '../../exec.js';
import { pollProvider, STOP } from '../../status/poll.js';

/** Position and track length in microseconds, tab-separated (a real tab: no shell). */
export const POSITION_ARGS = ['metadata', '--format', '{{position}}\t{{mpris:length}}'] as const;

/** Parses the POSITION_ARGS output. Unknown length (a stream) → 0. */
export function parsePosition(stdout: string): { positionSec: number; lengthSec: number } | null {
  const [pos, len] = stdout.replace(/\r?\n$/, '').split('\t');
  const p = Number(pos);
  if (pos === undefined || pos === '' || !Number.isFinite(p)) return null;
  const l = Number(len);
  return {
    positionSec: Math.max(0, p / 1e6),
    lengthSec: len && Number.isFinite(l) && l > 0 ? l / 1e6 : 0,
  };
}

const isEnoent = (err: unknown) => (err as { code?: unknown } | null)?.code === 'ENOENT';

/**
 * `media.position` (05/04): `playerctl` every second while subscribed (a seek slider is on
 * screen). No player → null; playerctl missing → null once, then no more polling.
 */
export function positionProvider(run: Runner = defaultRun, intervalMs = 1000) {
  return pollProvider({
    matches: (k) => k === 'media.position',
    intervalMs,
    makeRead: () => {
      let missing = false;
      return async () => {
        if (missing) return STOP;
        try {
          const { stdout } = await run('playerctl', POSITION_ARGS, 2000);
          return parsePosition(stdout);
        } catch (err) {
          if (isEnoent(err)) missing = true;
          // "No players found" exits non-zero.
          return null;
        }
      };
    },
  });
}
