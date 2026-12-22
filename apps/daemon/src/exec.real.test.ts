import { describe, expect, it, vi } from 'vitest';
import { capture, follow, run } from './exec.js';

// Real processes (no execa mock). Regression for clipboard.paste hanging: `wl-copy` forks a
// background child that keeps the output pipes open, so waiting on captured output never ends.
describe('exec with a command that leaves a background child', () => {
  // `sh -c 'sleep 3 & exit 0'` mimics wl-copy: the parent exits at once, the child holds stdout.
  const forking = ['-c', 'sleep 3 & exit 0'] as const;

  it('ignoreOutput returns as soon as the parent exits', async () => {
    const t = Date.now();
    await expect(run('sh', forking, { ignoreOutput: true, timeoutMs: 2000 })).resolves.toEqual({
      stdout: '',
      exitCode: 0,
    });
    expect(Date.now() - t).toBeLessThan(1500);
  });

  it('still returns stdout normally when output is captured', async () => {
    await expect(run('sh', ['-c', 'printf hi'])).resolves.toEqual({ stdout: 'hi', exitCode: 0 });
  });
});

describe('follow (long-running children)', () => {
  it('streams stdout and reports the exit', async () => {
    const child = follow('sh', ['-c', 'printf "a\\nb\\n"']);
    let out = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    await expect(child.exited).resolves.toEqual({ code: undefined });
    expect(out).toBe('a\nb\n');
  });

  it('reports ENOENT for a missing program instead of throwing', async () => {
    const child = follow('controllerdeck-no-such-program', []);
    child.stdout.on('data', () => undefined);
    await expect(child.exited).resolves.toEqual({ code: 'ENOENT' });
  });

  it('kill() ends a child that would run forever', async () => {
    const child = follow('sleep', ['30']);
    child.kill();
    await expect(child.exited).resolves.toMatchObject({});
  });
});

describe('capture (a program with children of its own)', () => {
  const opts = (o: Partial<Parameters<typeof capture>[2]> = {}) => ({
    cwd: '/',
    env: { PATH: process.env.PATH },
    timeoutMs: 5000,
    maxChars: 10_000,
    signal: new AbortController().signal,
    ...o,
  });
  const sh = (script: string, o?: Partial<Parameters<typeof capture>[2]>) =>
    capture('sh', ['-c', script], opts(o));
  const isGone = (pid: string) =>
    vi.waitFor(() => expect(() => process.kill(Number(pid), 0)).toThrow());

  it('gives the output, also for a non-zero exit, with only the given environment', async () => {
    process.env.CD_TEST_LEAK = 'x';
    await expect(sh('printf "$A$CD_TEST_LEAK"; exit 1', { env: { A: 'a' } })).resolves.toEqual({
      stdout: 'a',
    });
    delete process.env.CD_TEST_LEAK;
  });

  it.each([
    ['that wait', 'sleep 60 & echo $!; wait'],
    ['that ignore SIGTERM', "trap '' TERM; sleep 60 & echo $!; wait; sleep 60"],
  ])('a timeout ends the children %s', async (_name, script) => {
    const r = await sh(script, { timeoutMs: 300 });
    expect(r.ended).toBe('timeout');
    await isGone(r.stdout.trim());
  });

  it('ends children that outlive the program', async () => {
    const r = await sh('sleep 60 >/dev/null & echo $!');
    expect(r.ended).toBeUndefined();
    await isGone(r.stdout.trim());
  });

  it('stops on too much output, an abort, and a missing program', async () => {
    await expect(sh('yes', { maxChars: 1000 })).resolves.toMatchObject({ ended: 'output' });
    const c = new AbortController();
    const running = sh('sleep 60', { signal: c.signal });
    c.abort();
    await expect(running).resolves.toMatchObject({ ended: 'aborted' });
    await expect(sh('true', { signal: c.signal })).resolves.toMatchObject({ ended: 'aborted' });
    await expect(capture('controllerdeck-no-such-program', [], opts())).resolves.toMatchObject({
      ended: 'not started',
    });
  });
});
