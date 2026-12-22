import type { NowPlayingValue } from '@controllerdeck/protocol';
import { follow as defaultFollow, type FollowProcess, type Follower } from '../../exec.js';
import type { StatusLog, StatusProvider } from '../../status/hub.js';

// A real tab in argv (no shell, so no escaping): playerctl copies it into each line.
export const PLAYERCTL_ARGS = [
  'metadata',
  '--follow',
  '--format',
  '{{status}}\t{{title}}\t{{artist}}\t{{playerName}}',
] as const;

const STATUS = { Playing: 'playing', Paused: 'paused', Stopped: 'stopped' } as const;

/** One `playerctl --follow` line. Empty (player gone) or unparsable → null (nothing playing). */
export function parsePlayerctlLine(line: string): NowPlayingValue {
  const parts = line.replace(/\r$/, '').split('\t');
  if (parts.length < 4) return null;
  const status = STATUS[parts[0] as keyof typeof STATUS];
  if (!status) return null;
  // A title may itself contain a tab: artist and player are always the last two fields.
  const player = parts[parts.length - 1] ?? '';
  const artist = parts[parts.length - 2] ?? '';
  const title = parts.slice(1, -2).join('\t');
  return {
    status,
    title: title.slice(0, 512),
    artist: artist.slice(0, 512),
    player: player.slice(0, 128),
  };
}

interface Follow {
  child: FollowProcess | null;
  timer?: NodeJS.Timeout;
  stopped: boolean;
  backoffMs: number;
}

/**
 * One `playerctl metadata --follow` child while subscribed. playerctl prints nothing until a
 * player shows up, so null is emitted after `quietMs` without a line. If playerctl exits it
 * is restarted with a growing delay; if it isn't installed it is never retried.
 */
export function mediaProvider(
  opts: {
    follow?: Follower;
    log?: StatusLog;
    quietMs?: number;
    minBackoffMs?: number;
    maxBackoffMs?: number;
  } = {},
): StatusProvider {
  const followFn = opts.follow ?? defaultFollow;
  const quietMs = opts.quietMs ?? 1000;
  const minBackoff = opts.minBackoffMs ?? 5000;
  const maxBackoff = opts.maxBackoffMs ?? 60_000;
  const states = new Map<string, Follow>();
  let missing = false;

  const spawn = (st: Follow, emit: (v: unknown) => void) => {
    if (st.stopped) return;
    if (missing) {
      emit(null);
      return;
    }
    let child: FollowProcess;
    try {
      child = followFn('playerctl', PLAYERCTL_ARGS);
    } catch (err) {
      opts.log?.warn({ err }, 'failed to start playerctl');
      return;
    }
    st.child = child;
    let sawLine = false;
    const quiet = setTimeout(() => {
      if (!sawLine && st.child === child) emit(null);
    }, quietMs);
    let buf = '';
    child.stdout.on('data', (chunk: Buffer | string) => {
      buf += chunk.toString();
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        sawLine = true;
        st.backoffMs = minBackoff; // healthy again
        if (st.child === child) emit(parsePlayerctlLine(line));
      }
      // A runaway line without a newline is not playerctl output we understand.
      if (buf.length > 8192) buf = '';
    });
    void child.exited.then(({ code }) => {
      clearTimeout(quiet);
      if (st.child !== child) return;
      st.child = null;
      if (st.stopped) return;
      emit(null);
      if (code === 'ENOENT') {
        missing = true;
        opts.log?.warn({}, 'playerctl not found: now-playing status tiles stay empty');
        return;
      }
      st.timer = setTimeout(() => spawn(st, emit), st.backoffMs);
      st.backoffMs = Math.min(st.backoffMs * 2, maxBackoff);
    });
  };

  return {
    matches: (k) => k === 'media.nowPlaying',
    start(key, emit) {
      const st: Follow = { child: null, stopped: false, backoffMs: minBackoff };
      states.set(key, st);
      spawn(st, emit);
    },
    stop(key) {
      const st = states.get(key);
      if (!st) return;
      states.delete(key);
      st.stopped = true;
      clearTimeout(st.timer);
      const child = st.child;
      st.child = null;
      child?.kill();
    },
  };
}
