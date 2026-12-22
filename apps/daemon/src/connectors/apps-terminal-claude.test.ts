import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// No real app, terminal or editor is ever started: execa is mocked and argv asserted.
vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: '' }) }));
const { execa } = await import('execa');

// A fake $HOME, $XDG_DATA_HOME and PATH, set before any connector module loads
// (the desktop index is made on first use).
const root = await mkdtemp(join(tmpdir(), 'cd-conn-'));
const home = join(root, 'home');
const bin = join(root, 'bin');
const project = join(home, 'Repositories', 'ControllerDeck');
await mkdir(project, { recursive: true });
await mkdir(join(home, '.local', 'share', 'applications'), { recursive: true });
await mkdir(join(root, 'outside'));
await symlink(join(root, 'outside'), join(home, 'escape'));
await writeFile(
  join(home, '.local', 'share', 'applications', 'test.fake-app.desktop'),
  '[Desktop Entry]\nType=Application\nName=Fake App\nExec=fake\nIcon=fake\n',
);
await mkdir(bin);
async function fakeBin(dir: string, name: string) {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), '#!/bin/sh\nexit 0\n');
  await chmod(join(dir, name), 0o755);
}
for (const name of ['ptyxis', 'claude', 'code', 'gtk-launch']) await fakeBin(bin, name);
await fakeBin(join(root, 'gt'), 'gnome-terminal');

const saved = { HOME: process.env.HOME, PATH: process.env.PATH, XDG: process.env.XDG_DATA_HOME };
process.env.HOME = home;
process.env.XDG_DATA_HOME = join(home, '.local', 'share');

afterAll(async () => {
  process.env.HOME = saved.HOME;
  process.env.PATH = saved.PATH;
  if (saved.XDG === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = saved.XDG;
  await rm(root, { recursive: true, force: true });
});

const log = { info: vi.fn(), warn: vi.fn() } as never;

/** Fresh module graph with the given PATH, like a daemon restart. */
async function load(path: string) {
  vi.resetModules();
  process.env.PATH = path;
  const { testContext, withParts } = await import('../test/platform.js');
  const { findOnPath } = await import('../platform/linux/which.js');
  const { desktopEntries } = await import('../platform/linux/desktop-entries.js');
  const { createLinuxPlatform } = await import('../platform/linux/index.js');
  const { loadRegistry } = await import('./registry.js');
  const { ConnectorError } = await import('./define.js');
  const registry = await loadRegistry();
  const platform = createLinuxPlatform({ log, find: (name, dirs) => findOnPath(name, path, dirs) });
  return {
    registry,
    withParts,
    ctx: testContext({ log, platform }),
    ConnectorError,
    desktopEntries,
  };
}

type Loaded = Awaited<ReturnType<typeof load>>;

async function invoke(l: Loaded, connector: string, params: unknown) {
  const r = l.registry.parse(connector, params);
  if (!r.ok) throw new Error(r.error);
  await r.connector.run(r.params as never, l.ctx);
}

function lastCall() {
  const call = vi.mocked(execa).mock.calls.at(-1) as unknown as [
    string,
    string[],
    { shell: boolean },
  ];
  expect(call[2].shell).toBe(false);
  return [call[0], ...call[1]];
}

const detached = [
  'systemd-run',
  '--user',
  '--collect',
  '--quiet',
  '--property=ExitType=cgroup',
  '--',
];

beforeEach(() => vi.mocked(execa).mockClear());
afterEach(() => vi.mocked(execa).mockClear());

describe('with ptyxis, claude and code on PATH', async () => {
  const l = await load(`${bin}:/usr/bin:/bin`);

  it('registers all five connectors with widget hints and the app picker', () => {
    const ids = l.registry.catalog().map((e) => e.id);
    for (const id of [
      'apps.launch',
      'files.open-folder',
      'terminal.new',
      'claude.open',
      'dev.open-in-vscode',
    ]) {
      expect(ids).toContain(id);
    }
    const apps = l.registry.catalog().find((e) => e.id === 'apps.launch')!;
    expect(apps.optionFields).toEqual(['app']);
    expect(apps.paramsSchema).toMatchObject({ properties: { app: { 'x-widget': 'app-picker' } } });
    const claude = l.registry.catalog().find((e) => e.id === 'claude.open')!;
    expect(claude.paramsSchema).toMatchObject({
      properties: {
        project: { 'x-widget': 'folder', type: 'string' },
        args: { enum: ['', '--continue', '--resume'] },
      },
      required: ['project'],
    });
    const term = l.registry.catalog().find((e) => e.id === 'terminal.new')!;
    expect(term.paramsSchema).toMatchObject({ properties: { cwd: { 'x-widget': 'folder' } } });
    expect(term.paramsSchema.required ?? []).toEqual([]);
  });

  describe('apps.launch', () => {
    it('lists installed apps for the picker', async () => {
      const r = await l.registry.options('apps.launch', 'app', l.ctx);
      expect(r.ok).toBe(true);
      const items = r.ok ? r.items : [];
      expect(items).toContainEqual({
        value: 'test.fake-app.desktop',
        label: 'Fake App',
        icon: 'fake',
      });
    });

    it('launches a known id via gtk-launch', async () => {
      await invoke(l, 'apps.launch', { app: 'test.fake-app.desktop' });
      expect(lastCall()).toEqual(['gtk-launch', 'test.fake-app.desktop']);
    });

    it.each(['nope.desktop', 'firefox', '-x.desktop', '../evil.desktop', 'a b.desktop'])(
      'keeps unknown or malformed id %s in a layout, but never starts it',
      async (app) => {
        expect(l.registry.validateAction('apps.launch', { app })).toEqual({ ok: true });
        await expect(invoke(l, 'apps.launch', { app })).rejects.toThrow(
          'App not installed on this PC',
        );
        expect(execa).not.toHaveBeenCalled();
      },
    );

    it.each(['', 'a\nb.desktop', 'a\0.desktop', 'x'.repeat(256)])(
      'rejects an empty, long or control-character id %j',
      (app) => {
        const r = l.registry.validateAction('apps.launch', { app });
        expect(r.ok).toBe(false);
        expect(!r.ok && r.error).toMatch(/^invalid_params: app: /);
      },
    );

    it('rejects an id that was uninstalled after validation', async () => {
      const { appsLaunch } = await import('./apps/launch.connector.js');
      const spy = vi.spyOn(l.desktopEntries(), 'has').mockReturnValue(false);
      await expect(appsLaunch.run({ app: 'test.fake-app.desktop' }, l.ctx)).rejects.toThrow(
        /App not installed/,
      );
      spy.mockRestore();
      expect(execa).not.toHaveBeenCalled();
    });
  });

  describe('folder params (files.open-folder, terminal.new, claude.open, dev.open-in-vscode)', () => {
    const cases: [string, string][] = [
      ['files.open-folder', 'path'],
      ['terminal.new', 'cwd'],
      ['claude.open', 'project'],
      ['dev.open-in-vscode', 'folder'],
    ];
    it.each(cases)('%s rejects outside $HOME, missing, and escaping symlinks', (id, field) => {
      for (const [p, msg] of [
        ['/etc', 'inside your home'],
        [join(root, 'outside'), 'inside your home'],
        [join(home, 'escape'), 'inside your home'],
        [join(home, 'nope'), 'does not exist'],
        ['relative/path', 'absolute'],
      ]) {
        const r = l.registry.validateAction(id, { [field]: p });
        expect(r.ok, `${id} ${p}`).toBe(false);
        expect(!r.ok && r.error).toContain(`invalid_params: ${field}: `);
        expect(!r.ok && r.error).toContain(msg);
      }
    });
  });

  it('files.open-folder opens the real path with gio', async () => {
    await invoke(l, 'files.open-folder', { path: '~/Repositories/ControllerDeck' });
    expect(lastCall()).toEqual(['gio', 'open', project]);
  });

  it('terminal.new opens ptyxis in the folder, detached', async () => {
    await invoke(l, 'terminal.new', { cwd: project });
    expect(lastCall()).toEqual([...detached, join(bin, 'ptyxis'), '--new-window', '-d', project]);
  });

  it('terminal.new defaults to $HOME', async () => {
    await invoke(l, 'terminal.new', {});
    expect(lastCall()).toEqual([...detached, join(bin, 'ptyxis'), '--new-window', '-d', home]);
  });

  describe('claude.open', () => {
    it.each([
      [{ project }, []],
      [{ project, args: '' }, []],
      [{ project, args: '--continue' }, ['--continue']],
      [{ project, args: '--resume' }, ['--resume']],
    ])('%o → ptyxis -- claude with fixed args', async (params, extra) => {
      await invoke(l, 'claude.open', params);
      expect(lastCall()).toEqual([
        ...detached,
        join(bin, 'ptyxis'),
        '--new-window',
        '-d',
        project,
        '--',
        join(bin, 'claude'),
        ...extra,
      ]);
    });

    it.each([
      { project, args: '--dangerously-skip-permissions' },
      { project, args: '--continue; rm -rf ~' },
      { project, args: ['--continue'] },
      { project, args: '-p hi' },
      { project, args: '--continue', extra: '--yolo' },
      { project, prompt: 'do things' },
    ])('rejects args outside the enum: %o', (params) => {
      expect(l.registry.validateAction('claude.open', params).ok).toBe(false);
    });
  });

  it('dev.open-in-vscode runs code -- <folder>, detached', async () => {
    await invoke(l, 'dev.open-in-vscode', { folder: project });
    expect(lastCall()).toEqual([...detached, join(bin, 'code'), '--', project]);
  });

  it('dev.open-in-vscode brings the window of that folder to the front', async () => {
    const win = (id: string, appId: string, title: string) => ({ id, appId, title, workspace: 0 });
    const code = 'com.microsoft.VSCode.desktop';
    const other = win('1', code, 'a.ts - Controller - Visual Studio Code');
    const browser = win('2', 'zen.desktop', 'x - ControllerDeck - Zen');
    const opened = win('3', code, 'b.ts - ControllerDeck - Visual Studio Code');
    const listWindows = vi
      .fn()
      .mockResolvedValueOnce([other, browser]) // before
      .mockResolvedValueOnce([other, browser]) // not there yet
      .mockResolvedValue([other, browser, opened]);
    const focusWindow = vi.fn().mockResolvedValue(true);
    const api = { listWindows, focusWindow } as never;
    const params = l.registry.get('dev.open-in-vscode')!.params.parse({ folder: project });
    const platform = l.withParts(l.ctx.platform, { windows: { ok: true, api } });
    await l.registry.get('dev.open-in-vscode')!.run(params, { ...l.ctx, platform });
    expect(focusWindow.mock.calls).toEqual([['3']]);
  });

  it('dev.open-in-vscode is done when the extension goes away while it waits', async () => {
    const listWindows = vi.fn().mockResolvedValue([]);
    let on = true;
    const platform = l.withParts(l.ctx.platform, {
      get windows() {
        const api = { listWindows } as never;
        return on ? { ok: true as const, api } : { ok: false as const, reason: 'Off' };
      },
    });
    const params = l.registry.get('dev.open-in-vscode')!.params.parse({ folder: project });
    const done = l.registry.get('dev.open-in-vscode')!.run(params, { ...l.ctx, platform });
    await vi.waitFor(() => expect(listWindows).toHaveBeenCalledTimes(2));
    on = false;
    await done;
    expect(listWindows).toHaveBeenCalledTimes(2);
  });
});

describe('with only gnome-terminal on PATH', async () => {
  const l = await load(`${join(root, 'gt')}:/nonexistent`);

  it('terminal.new falls back to gnome-terminal', async () => {
    await invoke(l, 'terminal.new', { cwd: project });
    expect(lastCall()).toEqual([
      ...detached,
      join(root, 'gt', 'gnome-terminal'),
      `--working-directory=${project}`,
    ]);
  });

  it('claude.open reports a missing claude binary, and spawns nothing', async () => {
    await expect(invoke(l, 'claude.open', { project })).rejects.toBeInstanceOf(l.ConnectorError);
    await expect(invoke(l, 'claude.open', { project })).rejects.toThrow(/claude not found/);
    expect(execa).not.toHaveBeenCalled();
  });

  it('dev.open-in-vscode reports a missing code binary', async () => {
    await expect(invoke(l, 'dev.open-in-vscode', { folder: project })).rejects.toThrow(
      /not installed/,
    );
  });
});

describe('claude in ~/.local/bin but not on PATH (systemd unit)', async () => {
  beforeAll(() => fakeBin(join(home, '.local', 'bin'), 'claude'));
  const l = await load(`${join(root, 'gt')}`);

  it('still finds claude and runs it by absolute path in gnome-terminal', async () => {
    await invoke(l, 'claude.open', { project, args: '--continue' });
    expect(lastCall()).toEqual([
      ...detached,
      join(root, 'gt', 'gnome-terminal'),
      `--working-directory=${project}`,
      '--',
      join(home, '.local', 'bin', 'claude'),
      '--continue',
    ]);
  });
});

describe('the terminal chosen in the settings (07/02)', () => {
  it('opens after a restart, and at once when it is changed', async () => {
    const two = join(root, 'two');
    await fakeBin(two, 'gnome-terminal');
    await fakeBin(two, 'kitty');
    await load(two);
    const { buildServer } = await import('../server.js');
    const { need } = await import('../platform/platform.js');
    const configDir = join(root, 'config');
    const serve = () =>
      buildServer({ port: 7545, configDir, notify: async () => {}, statusProviders: [] });
    const opened = async (app: Awaited<ReturnType<typeof serve>>) => {
      await need(app.platform.terminal).open(project);
      return lastCall().slice(detached.length);
    };
    const app = await serve();
    expect(await opened(app)).toEqual([
      join(two, 'gnome-terminal'),
      `--working-directory=${project}`,
    ]);
    const kitty = [join(two, 'kitty'), '--directory', project];
    await app.config.put({ ...app.config.get(), settings: { terminal: 'kitty' } }, 0);
    expect(await opened(app)).toEqual(kitty);
    await app.close();
    const again = await serve();
    expect(await opened(again)).toEqual(kitty);
    await again.close();
  });
});

describe('with no terminal', async () => {
  const l = await load('/nonexistent');
  it('terminal.new reports it', async () => {
    await expect(invoke(l, 'terminal.new', {})).rejects.toThrow(/No terminal found/);
  });
});
