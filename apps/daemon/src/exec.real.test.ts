import { describe, expect, it } from 'vitest';
import { follow, run } from './exec.js';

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
