import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Runner } from '../exec.js';
import { gitProvider, parseGitStatus, type WatchDir } from './git.js';

const PORCELAIN = `# branch.oid 1234567890abcdef
# branch.head main
# branch.upstream origin/main
# branch.ab +2 -3
1 .M N... 100644 100644 100644 aaa bbb src/a.ts
2 R. N... 100644 100644 100644 aaa bbb R100 new.ts\told.ts
u UU N... 100644 100644 100644 100644 aaa bbb ccc conflict.ts
? untracked.txt
`;

describe('parseGitStatus', () => {
  it('reads branch, ahead/behind and the changed count', () => {
    expect(parseGitStatus(PORCELAIN)).toEqual({ branch: 'main', ahead: 2, behind: 3, changed: 4 });
  });

  it('handles a clean branch without upstream', () => {
    expect(parseGitStatus('# branch.oid abc\n# branch.head feat/x\n')).toEqual({
      branch: 'feat/x',
      ahead: 0,
      behind: 0,
      changed: 0,
    });
  });

  it('reports a detached HEAD as branch null', () => {
    expect(parseGitStatus('# branch.oid abc\n# branch.head (detached)\n? x\n')).toEqual({
      branch: null,
      ahead: 0,
      behind: 0,
      changed: 1,
    });
  });
});

function fakeWatch() {
  const listeners = new Map<string, (file: string | null) => void>();
  const closed: string[] = [];
  const watchDir: WatchDir = vi.fn((dir, onChange) => {
    listeners.set(dir, onChange);
    return { close: () => void closed.push(dir) };
  });
  return { watchDir, listeners, closed };
}

describe('gitProvider', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs git status safely every 5s and on a HEAD change; stop closes the watcher', async () => {
    const run = vi.fn(async () => ({ stdout: PORCELAIN, exitCode: 0 }));
    const w = fakeWatch();
    const p = gitProvider({ run: run as unknown as Runner, stat: async () => ({}), ...w });
    const emit = vi.fn();
    p.start('git:/home/u/proj', emit);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledWith(
      'git',
      ['-c', 'core.fsmonitor=false', '-C', '/home/u/proj', 'status', '--porcelain=v2', '--branch'],
      { timeoutMs: 5000, env: { GIT_OPTIONAL_LOCKS: '0' } },
    );
    expect(emit).toHaveBeenCalledWith({ branch: 'main', ahead: 2, behind: 3, changed: 4 });

    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(2);

    const onChange = w.listeners.get('/home/u/proj/.git')!;
    onChange('index'); // not HEAD: ignored
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    onChange('HEAD');
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(3);

    p.stop('git:/home/u/proj');
    expect(w.closed).toEqual(['/home/u/proj/.git']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('reports a missing folder without running git', async () => {
    const run = vi.fn();
    const p = gitProvider({
      run: run as unknown as Runner,
      stat: async () => {
        throw new Error('ENOENT');
      },
      ...fakeWatch(),
    });
    const emit = vi.fn();
    p.start('git:/nope', emit);
    await vi.advanceTimersByTimeAsync(0);
    expect(emit).toHaveBeenCalledWith({ error: 'Folder not found' });
    expect(run).not.toHaveBeenCalled();
    p.stop('git:/nope');
  });

  it('reports a folder that is not a repo', async () => {
    const run = vi.fn(async () => {
      throw Object.assign(new Error('exit 128'), {
        exitCode: 128,
        stderr: 'fatal: not a git repository (or any of the parent directories): .git',
      });
    });
    const p = gitProvider({
      run: run as unknown as Runner,
      stat: async () => ({}),
      ...fakeWatch(),
    });
    const emit = vi.fn();
    p.start('git:/tmp/plain', emit);
    await vi.advanceTimersByTimeAsync(0);
    expect(emit).toHaveBeenCalledWith({ error: 'Not a git repository' });
    p.stop('git:/tmp/plain');
  });

  it('keeps polling when the .git folder cannot be watched', async () => {
    const run = vi.fn(async () => ({ stdout: '# branch.head main\n', exitCode: 0 }));
    const p = gitProvider({
      run: run as unknown as Runner,
      stat: async () => ({}),
      watchDir: () => {
        throw new Error('ENOTDIR');
      },
    });
    const emit = vi.fn();
    p.start('git:/wt', emit);
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(2);
    p.stop('git:/wt');
  });
});
