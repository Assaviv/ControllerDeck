import { watch as fsWatch } from 'node:fs';
import { stat as fsStat } from 'node:fs/promises';
import { join } from 'node:path';
import { GIT_PREFIX, type GitValue, type StateKey } from '@controllerdeck/protocol';
import { run as defaultRun, type Runner } from '../exec.js';
import type { StatusProvider } from './hub.js';
import { pollProvider } from './poll.js';

/** `git status --porcelain=v2 --branch` → branch, ahead/behind, changed + untracked count. */
export function parseGitStatus(stdout: string): GitValue {
  let branch: string | null = null;
  let ahead = 0;
  let behind = 0;
  let changed = 0;
  for (const line of stdout.split('\n')) {
    if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length).trim();
      branch = head === '(detached)' ? null : head.slice(0, 256);
    } else if (line.startsWith('# branch.ab ')) {
      const m = /^# branch\.ab \+(\d+) -(\d+)/.exec(line);
      if (m) {
        ahead = Number(m[1]);
        behind = Number(m[2]);
      }
    } else if (/^[12u?] /.test(line)) changed++;
  }
  return { branch, ahead, behind, changed };
}

export type WatchDir = (dir: string, onChange: (file: string | null) => void) => { close(): void };

// The `.git` folder, not HEAD itself: git replaces HEAD by rename on checkout, which would
// leave a watch on the old file deaf after the first branch switch.
const defaultWatchDir: WatchDir = (dir, onChange) => {
  const w = fsWatch(dir, { persistent: false }, (_ev, file) => onChange(file?.toString() ?? null));
  w.on('error', () => w.close());
  return w;
};

export interface GitProviderOptions {
  run?: Runner;
  stat?: (path: string) => Promise<unknown>;
  watchDir?: WatchDir;
  intervalMs?: number;
}

const errCode = (err: unknown) =>
  typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
const errStderr = (err: unknown) =>
  typeof err === 'object' && err !== null ? String((err as { stderr?: unknown }).stderr ?? '') : '';

/**
 * `git status` every 5s, and right away when `.git/HEAD` changes (branch switch). Only for
 * folders the hub allowed, i.e. ones a status tile in the config names.
 */
export function gitProvider(opts: GitProviderOptions = {}): StatusProvider {
  const run = opts.run ?? defaultRun;
  const stat = opts.stat ?? fsStat;
  const watchDir = opts.watchDir ?? defaultWatchDir;
  const watchers = new Map<StateKey, { close(): void }>();

  const read = async (dir: string): Promise<GitValue> => {
    try {
      await stat(dir);
    } catch {
      return { error: 'Folder not found' };
    }
    try {
      const { stdout } = await run(
        'git',
        // fsmonitor would let the repo's own .git/config run a program on every poll.
        ['-c', 'core.fsmonitor=false', '-C', dir, 'status', '--porcelain=v2', '--branch'],
        // No index.lock while polling, so the user's own git commands never collide with us.
        { timeoutMs: 5000, env: { GIT_OPTIONAL_LOCKS: '0' } },
      );
      return parseGitStatus(stdout);
    } catch (err) {
      if (errCode(err) === 'ENOENT') return { error: 'git is not installed' };
      if (/not a git repository/i.test(errStderr(err))) return { error: 'Not a git repository' };
      return { error: 'git status failed' };
    }
  };

  const poll = pollProvider({
    matches: (k) => k.startsWith(GIT_PREFIX),
    intervalMs: opts.intervalMs ?? 5000,
    makeRead: (key) => () => read(key.slice(GIT_PREFIX.length)),
  });

  return {
    matches: poll.matches,
    start(key, emit) {
      poll.start(key, emit);
      try {
        const w = watchDir(join(key.slice(GIT_PREFIX.length), '.git'), (file) => {
          if (file === null || file === 'HEAD') poll.refresh(key);
        });
        watchers.set(key, w);
      } catch {
        // No .git folder (not a repo, or a worktree whose .git is a file): polling covers it.
      }
    },
    stop(key) {
      poll.stop(key);
      watchers.get(key)?.close();
      watchers.delete(key);
    },
  };
}
