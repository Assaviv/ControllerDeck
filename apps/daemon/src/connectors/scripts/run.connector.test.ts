import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { testContext as createContext } from '../../test/platform.js';
import { listScripts, resolveScript } from './resolve.js';
import { scriptsRun } from './run.connector.js';

// A temp XDG_CONFIG_HOME: the real ~/.config/controllerdeck is never touched.
let base: string;
let dir: string;
const oldXdg = process.env.XDG_CONFIG_HOME;
const ctx = createContext({ log: { info: vi.fn(), warn: vi.fn() } as never });

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'cdeck-scripts-'));
  process.env.XDG_CONFIG_HOME = join(base, 'config');
  dir = join(base, 'config', 'controllerdeck', 'scripts');
  await mkdir(dir, { recursive: true });
  const outside = join(base, 'outside.sh');
  await writeFile(outside, '#!/bin/sh\necho outside\n', { mode: 0o755 });
  await writeFile(join(dir, 'hello.sh'), '#!/bin/sh\necho "hi from $PWD"\n', { mode: 0o755 });
  await writeFile(join(dir, 'big.sh'), '#!/bin/sh\nhead -c 10000 /dev/zero | tr "\\0" x\n', {
    mode: 0o755,
  });
  await writeFile(join(dir, 'fail.sh'), '#!/bin/sh\nexit 3\n', { mode: 0o755 });
  await writeFile(join(dir, 'noexec.sh'), '#!/bin/sh\necho no\n', { mode: 0o644 });
  await symlink(outside, join(dir, 'escape.sh'));
  await symlink('/bin/sh', join(dir, 'sh'));
  await symlink(join(dir, 'hello.sh'), join(dir, 'alias.sh'));
  await mkdir(join(dir, 'subdir'));
  await chmod(join(dir, 'noexec.sh'), 0o644);
});

afterAll(async () => {
  if (oldXdg === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = oldXdg;
  await rm(base, { recursive: true, force: true });
});

describe('resolveScript', () => {
  it('accepts an executable file in the dir', async () => {
    expect(await resolveScript(dir, 'hello.sh')).toEqual({
      ok: true,
      path: join(dir, 'hello.sh'),
    });
  });

  it('accepts a symlink that stays inside the dir (runs the target)', async () => {
    expect(await resolveScript(dir, 'alias.sh')).toEqual({ ok: true, path: join(dir, 'hello.sh') });
  });

  it.each([
    ['../../bin/sh', 'bad script name'],
    ['a/b', 'bad script name'],
    ['/bin/sh', 'bad script name'],
    ['..', 'bad script name'],
    ['.hidden', 'bad script name'],
    ['x;rm', 'bad script name'],
    ['escape.sh', 'script is outside the scripts dir'],
    ['sh', 'script is outside the scripts dir'],
    ['noexec.sh', 'script is not executable'],
    ['subdir', 'script is not a regular file'],
    ['missing.sh', 'script not found'],
  ])('rejects %j (%s)', async (name, error) => {
    expect(await resolveScript(dir, name)).toEqual({ ok: false, error });
  });

  it('lists only runnable scripts', async () => {
    expect(await listScripts(dir)).toEqual(['alias.sh', 'big.sh', 'fail.sh', 'hello.sh']);
    expect(await listScripts(join(base, 'nope'))).toEqual([]);
  });
});

describe('scripts.run', () => {
  it('rejects bad names at the schema', () => {
    for (const script of ['../../bin/sh', 'a/b', 'x y']) {
      expect(scriptsRun.params.safeParse({ script }).success).toBe(false);
    }
    expect(scriptsRun.params.safeParse({ script: 'a.sh', args: ['x'] }).success).toBe(false);
  });

  it('runs the script in $HOME and returns its stdout', async () => {
    const r = await scriptsRun.run({ script: 'hello.sh' }, ctx);
    expect(r).toEqual({ output: `hi from ${process.env.HOME}` });
  });

  it('caps output at 4 KB', async () => {
    const r = await scriptsRun.run({ script: 'big.sh' }, ctx);
    expect(r?.output).toBe('x'.repeat(4096));
  });

  it('reports a non-zero exit', async () => {
    await expect(scriptsRun.run({ script: 'fail.sh' }, ctx)).rejects.toThrow(
      'script exited with code 3',
    );
  });

  it.each(['escape.sh', 'sh', 'noexec.sh', '..'])('refuses to run %j', async (script) => {
    await expect(scriptsRun.run({ script }, ctx)).rejects.toMatchObject({ name: 'ConnectorError' });
  });

  it('offers the runnable scripts as options', async () => {
    const items = await scriptsRun.options!.script!(ctx);
    expect(items.map((i) => i.value)).toEqual(['alias.sh', 'big.sh', 'fail.sh', 'hello.sh']);
  });
});
