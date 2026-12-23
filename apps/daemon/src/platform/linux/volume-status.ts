import { run as defaultRun, type Runner } from '../../exec.js';
import { parseVolume } from './volume.js';
import { pollProvider, SKIP, STOP } from '../../status/poll.js';

const isEnoent = (err: unknown) =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ENOENT';

/** `wpctl get-volume` every 2s. Without wpctl (no PipeWire) the tile just stays empty. */
export function volumeProvider(
  run: Runner = defaultRun,
  log?: { warn(obj: object, msg: string): void },
  intervalMs = 2000,
) {
  return pollProvider({
    matches: (k) => k === 'volume',
    intervalMs,
    makeRead: () => async () => {
      try {
        const { stdout } = await run('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@'], 2000);
        const v = parseVolume(stdout);
        // wpctl can boost past the 150% the contract allows; the tile can't show more anyway.
        return v ? { percent: Math.min(150, v.percent), muted: v.muted } : SKIP;
      } catch (err) {
        if (isEnoent(err)) {
          log?.warn({}, 'wpctl not found: volume status tiles stay empty');
          return STOP;
        }
        // A transient failure (PipeWire restarting): try again next round.
        return SKIP;
      }
    },
  });
}
