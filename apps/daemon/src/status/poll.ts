import type { StateKey } from '@controllerdeck/protocol';
import type { StatusProvider } from './hub.js';

/** Returned by a poll read to end polling for that key until it is subscribed again. */
export const STOP = Symbol('stop');
/** Returned by a poll read when there is nothing to emit this round. */
export const SKIP = Symbol('skip');

export type PollRead = (key: StateKey) => Promise<unknown>;

interface Poll {
  timer?: NodeJS.Timeout;
  stopped: boolean;
}

/**
 * A provider that calls `read` right away and then every `intervalMs`. The next round is
 * scheduled only after the previous read settles, so a slow command never piles up.
 * `makeRead` runs once per start, so a read can keep state (e.g. the previous CPU sample).
 */
export function pollProvider(opts: {
  matches: (key: StateKey) => boolean;
  intervalMs: number;
  makeRead: (key: StateKey) => PollRead;
  onError?: (key: StateKey, err: unknown) => void;
}): StatusProvider & { refresh(key: StateKey): void } {
  const polls = new Map<StateKey, Poll & { tick: () => void }>();
  return {
    matches: opts.matches,
    start(key, emit) {
      const read = opts.makeRead(key);
      const poll: Poll & { tick: () => void } = { stopped: false, tick: () => undefined };
      let running = false;
      let again = false;
      poll.tick = () => {
        clearTimeout(poll.timer);
        if (poll.stopped) return;
        // A refresh during a read runs once more right after it instead of in parallel.
        if (running) {
          again = true;
          return;
        }
        running = true;
        read(key)
          .then(
            (v) => {
              if (v === STOP) poll.stopped = true;
              else if (v !== SKIP && !poll.stopped) emit(v);
            },
            (err: unknown) => opts.onError?.(key, err),
          )
          .finally(() => {
            running = false;
            if (poll.stopped) return;
            if (again) {
              again = false;
              poll.tick();
            } else poll.timer = setTimeout(poll.tick, opts.intervalMs);
          });
      };
      polls.set(key, poll);
      poll.tick();
    },
    stop(key) {
      const poll = polls.get(key);
      if (!poll) return;
      poll.stopped = true;
      clearTimeout(poll.timer);
      polls.delete(key);
    },
    /** Read now instead of waiting for the next round (e.g. git HEAD changed). */
    refresh(key) {
      polls.get(key)?.tick();
    },
  };
}
