import {
  SliderProps,
  enabledTileTypes,
  sliderStateKey,
  type SliderSet,
  type StateKey,
  type Tile,
} from '@controllerdeck/protocol';
import { ConnectorError } from '../connectors/define.js';
import { runYdotool } from '../connectors/keys/ydotool.js';
import { run as defaultRun, type Runner } from '../exec.js';
import { send } from '../ws/send.js';
import { ScrollDriver, wheelArgs, type Axis } from './scroll.js';
import { absoluteSetters, type AbsoluteTarget } from './targets.js';
import type { DeckSocket } from '../ws/socket.js';

// `slider.set` (05/04). The target comes from the saved tile, never from the phone. Each
// tile has one lane: a value that arrives while a set is still running replaces the waiting
// one (latest wins), so a fast drag costs at most one extra command, never a backlog.

/** At most one `slider.error` per tile per this long (a failing drag sends dozens of sets). */
export const ERROR_INTERVAL_MS = 1000;

export interface SliderServiceOptions {
  /** A saved tile by id (`ConfigStore.findTile`). */
  findTile: (tileId: string) => Tile | undefined;
  /** The config's settings, for `enabledAddons`. */
  settings: () => { enabledAddons?: readonly string[] };
  /** Runs the setters' commands; defaults to the guarded `exec.run`. */
  run?: Runner;
  /** Sends wheel clicks for scroll sliders; defaults to `ydotool mousemove --wheel`. */
  wheel?: (axis: Axis, n: number) => Promise<void>;
  /** Asks the status hub for a fresh value once a drag's last set is done. */
  refresh?: (key: StateKey) => void;
  log: { warn(obj: object, msg: string): void };
  now?: () => number;
  /** Scroll timing, for tests. */
  scroll?: { stepMs?: number; idleMs?: number };
}

interface Job {
  value: number;
  target: AbsoluteTarget;
  socket: DeckSocket;
}

interface Lane {
  pending?: Job;
}

interface Scroll {
  driver: ScrollDriver;
  socket: DeckSocket;
}

type Resolved = { ok: true; props: SliderProps } | { ok: false; error: string };

const message = (err: unknown) =>
  err instanceof ConnectorError ? err.message.slice(0, 200) || 'failed' : 'failed';

export function createSliderService(opts: SliderServiceOptions) {
  const run = opts.run ?? defaultRun;
  const setters = absoluteSetters(run);
  const wheel =
    opts.wheel ?? ((axis: Axis, n: number) => runYdotool({ exec: run }, wheelArgs(axis, n)));
  const now = opts.now ?? Date.now;
  /** Tiles with a set running; the entry holds the value waiting behind it. */
  const lanes = new Map<string, Lane>();
  const scrolls = new Map<string, Scroll>();
  const lastError = new Map<string, number>();

  const report = (socket: DeckSocket, tileId: string, error: string) => {
    const t = now();
    if (t - (lastError.get(tileId) ?? -Infinity) < ERROR_INTERVAL_MS) return;
    lastError.set(tileId, t);
    send(socket, { type: 'slider.error', tileId, error });
  };

  const resolve = (tileId: string): Resolved => {
    const tile = opts.findTile(tileId);
    if (!tile) return { ok: false, error: 'unknown_tile' };
    if (tile.type !== 'slider') return { ok: false, error: 'not_a_slider' };
    if (!enabledTileTypes(opts.settings()).has('slider')) return { ok: false, error: 'addon_off' };
    const props = SliderProps.safeParse(tile.props);
    return props.success ? { ok: true, props: props.data } : { ok: false, error: 'invalid_props' };
  };

  const stopScroll = (tileId: string) => {
    scrolls.get(tileId)?.driver.stop();
    scrolls.delete(tileId);
  };

  const pump = async (tileId: string, lane: Lane, first: Job) => {
    let job: Job | undefined = first;
    let last = first.target;
    while (job) {
      last = job.target;
      try {
        await setters[job.target](job.value);
      } catch (err) {
        if (!(err instanceof ConnectorError)) opts.log.warn({ err, tileId }, 'slider set failed');
        report(job.socket, tileId, message(err));
      }
      job = lane.pending;
      lane.pending = undefined;
    }
    lanes.delete(tileId);
    // The drag has settled: show the real value now, not at the next poll.
    const key = sliderStateKey(last);
    if (key) opts.refresh?.(key);
  };

  const set = (msg: SliderSet, socket: DeckSocket): void => {
    const { tileId, value } = msg;
    const r = resolve(tileId);
    if (!r.ok) {
      stopScroll(tileId);
      return report(socket, tileId, r.error);
    }
    const { target, orientation } = r.props;
    if (target === 'scroll') {
      let s = scrolls.get(tileId);
      if (!s) {
        const entry: Scroll = {
          socket,
          driver: new ScrollDriver({
            wheel,
            onError: (err) => {
              if (scrolls.get(tileId) === entry) scrolls.delete(tileId);
              report(entry.socket, tileId, message(err));
            },
            now,
            ...opts.scroll,
          }),
        };
        s = entry;
        scrolls.set(tileId, s);
      }
      s.socket = socket;
      s.driver.update(value, orientation);
      if (!s.driver.running) scrolls.delete(tileId);
      return;
    }
    // The tile was switched away from scroll mid-drag.
    stopScroll(tileId);
    const job: Job = { value, target, socket };
    const lane = lanes.get(tileId);
    if (lane) {
      lane.pending = job;
      return;
    }
    const fresh: Lane = {};
    lanes.set(tileId, fresh);
    void pump(tileId, fresh, job);
  };

  /** A socket closed: its scroll sliders stop at once (nobody is holding them any more). */
  const drop = (socket: DeckSocket): void => {
    for (const [tileId, s] of [...scrolls]) if (s.socket === socket) stopScroll(tileId);
  };

  const close = (): void => {
    for (const tileId of [...scrolls.keys()]) stopScroll(tileId);
  };

  return { set, drop, close };
}

export type SliderService = ReturnType<typeof createSliderService>;
