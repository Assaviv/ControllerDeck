import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: 'out' }) }));

const { execa } = await import('execa');
const { run } = await import('./exec.js');
const { testContext: createContext } = await import('./test/platform.js');

const lastOptions = () =>
  (vi.mocked(execa).mock.calls.at(-1) as unknown as [string, string[], Record<string, unknown>])[2];

describe('exec guard', () => {
  beforeEach(() => vi.mocked(execa).mockClear());

  it('always passes shell:false, a 10s timeout and ignores stdin', async () => {
    expect(await run('true', [])).toEqual({ stdout: 'out', exitCode: 0 });
    expect(lastOptions()).toMatchObject({ shell: false, timeout: 10_000, stdin: 'ignore' });
  });

  it('passes input, cwd, env and a custom timeout, still with shell:false', async () => {
    await run('ydotool', ['type', '--file', '-'], {
      input: 'hi',
      cwd: '/tmp',
      env: { A: 'b' },
      timeoutMs: 60_000,
    });
    expect(lastOptions()).toMatchObject({
      shell: false,
      input: 'hi',
      cwd: '/tmp',
      env: { A: 'b' },
      timeout: 60_000,
    });
    expect(lastOptions()).not.toHaveProperty('stdin');
  });

  it.each([{ shell: true }, { shell: '/bin/bash' }, { shell: false }, { detached: true }])(
    'refuses option %o before spawning',
    async (opts) => {
      await expect(run('ls', [], opts as never)).rejects.toThrow(/not allowed/);
      expect(execa).not.toHaveBeenCalled();
    },
  );

  it('refuses a non-array argv (no string commands)', async () => {
    await expect(run('ls -la', 'x' as never)).rejects.toThrow(/array/);
    expect(execa).not.toHaveBeenCalled();
  });

  it('ctx.exec goes through the guard and logs the call without input', async () => {
    const info = vi.fn();
    const ctx = createContext({ log: { info, warn: vi.fn() } as never });
    await expect(ctx.exec('ls', [], { shell: true } as never)).rejects.toThrow(/not allowed/);
    await ctx.exec('wl-copy', [], { input: 'secret' });
    expect(lastOptions()).toMatchObject({ shell: false, input: 'secret' });
    expect(JSON.stringify(info.mock.calls)).not.toContain('secret');
  });

  it('ctx.open refuses option-looking targets', async () => {
    const ctx = createContext({ log: { info: vi.fn(), warn: vi.fn() } as never });
    await expect(ctx.open('--help')).rejects.toThrow();
    expect(execa).not.toHaveBeenCalled();
  });

  it('ctx.promptOnPhone is a stub until 02/04', async () => {
    const ctx = createContext({ log: { info: vi.fn(), warn: vi.fn() } as never });
    await expect(ctx.promptOnPhone('Search')).rejects.toThrow('prompt_unavailable');
  });
});
