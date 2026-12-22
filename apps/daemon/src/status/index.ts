import type { StateKey } from '@controllerdeck/protocol';
import type { Part, Platform } from '../platform/platform.js';
import type { StatusLog, StatusProvider } from './hub.js';
import { gitProvider } from './git.js';

export { StatusHub, MAX_KEYS_PER_SOCKET, type StatusProvider } from './hub.js';

/**
 * One key fed by a part of the platform. The part is read when the first phone subscribes: when
 * it is missing the tile shows its "no value" state (`none`, or nothing at all).
 */
function fromPart<T>(
  key: StateKey,
  log: StatusLog,
  part: () => Part<T>,
  pick: (api: T) => StatusProvider,
  none?: null,
): StatusProvider {
  let running: StatusProvider | undefined;
  return {
    matches: (k) => k === key,
    start(k, emit) {
      const p = part();
      if (p.ok) {
        running = pick(p.api);
        return running.start(k, emit);
      }
      log.warn({ key, reason: p.reason }, 'status tiles stay empty');
      if (none === null) emit(null);
    },
    stop(k) {
      running?.stop(k);
      running = undefined;
    },
    refresh: (k) => running?.refresh?.(k),
  };
}

export function defaultStatusProviders(platform: Platform, log: StatusLog): StatusProvider[] {
  const stats = () => platform.stats;
  const media = () => platform.media;
  return [
    fromPart('sys.cpu', log, stats, (s) => s.cpu),
    fromPart('sys.mem', log, stats, (s) => s.memory),
    fromPart('media.nowPlaying', log, media, (m) => m.nowPlaying, null),
    fromPart(
      'volume',
      log,
      () => platform.audio,
      (a) => a.volume,
    ),
    gitProvider(),
    fromPart(
      'system.brightness',
      log,
      () => platform.brightness,
      (b) => b.level,
      null,
    ),
    fromPart('media.position', log, media, (m) => m.position, null),
  ];
}
