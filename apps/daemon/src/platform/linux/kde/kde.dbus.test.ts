// KDE Plasma (07/03) against a fake KWin on a *private* bus, never the user's: the daemon's real
// client and its real scripts. Skipped when dbus-daemon isn't installed.
import { spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import dbus from 'dbus-next';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WindowInfo } from '@controllerdeck/protocol';
import { FakeKWin, privateBus } from '../../../test/fake-kwin.js';
import type { Part, Windows } from '../../platform.js';
import { DesktopEntryIndex } from '../desktop-entries.js';
import { createLinuxPlatform } from '../index.js';
import { KWinClient } from './kwin.js';
import { DAEMON_NAME, DAEMON_PATH } from './scripts.js';
import { createKdeWindows, toWindowInfo } from './windows.js';

const hasDbusDaemon = spawnSync('dbus-daemon', ['--version']).status === 0;
const WATCHER = 'controllerdeck-watcher';
const log = { info: vi.fn(), warn: vi.fn() };

const until = async (pred: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe.skipIf(!hasDbusDaemon)('KDE Plasma on a private bus', () => {
  let daemon: ChildProcess;
  let address: string;
  let dir: string;
  let index: DesktopEntryIndex;
  let kwin: FakeKWin;
  const clients: KWinClient[] = [];
  const buses: dbus.MessageBus[] = [];

  beforeAll(async () => {
    ({ address, process: daemon } = await privateBus());
    dir = await mkdtemp(join(tmpdir(), 'cd-kde-'));
    const app = (id: string, name: string, extra = '') =>
      writeFileSync(
        join(dir, `${id}.desktop`),
        `[Desktop Entry]\nType=Application\nName=${name}\n${extra}`,
      );
    app('org.x.App', 'App');
    app('org.x.Closed', 'Closed');
    app('code', 'Visual Studio Code', 'StartupWMClass=Code\n');
    index = new DesktopEntryIndex({ dirs: [dir], watch: false, desktop: 'kde' });
  });
  afterAll(async () => {
    daemon.kill();
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    kwin = new FakeKWin(address);
    await kwin.start();
  });
  afterEach(async () => {
    await Promise.all(clients.splice(0).map((c) => c.stop()));
    buses.splice(0).forEach((b) => b.disconnect());
    kwin.stop();
  });

  const connect = () => {
    const bus = dbus.sessionBus({ busAddress: address });
    bus.on('error', () => {});
    buses.push(bus);
    return bus;
  };
  /** A command's script is unloaded after its answer. */
  const onlyWatcher = () => until(() => kwin.names().join() === WATCHER);
  const scripts = () => join(dir, 'controllerdeck', 'kwin');

  /** The windows part, with what the rest of the daemon hears. */
  const setup = async (answerMs = 1000) => {
    const heard: [boolean, WindowInfo | null][] = [];
    const client = new KWinClient({
      log,
      answerMs,
      runtimeDir: dir,
      bus: () => dbus.sessionBus({ busAddress: address }),
      onWindow: (ok, raw) => heard.push([ok, toWindowInfo(raw, index) ?? null]),
    });
    clients.push(client);
    const launch = vi.fn(async () => {});
    const part = createKdeWindows({ kwin: client, index: () => index, launch, log });
    await client.start();
    const api = (): Windows => (part() as Extract<Part<Windows>, { ok: true }>).api;
    return { client, part, api, heard, launch, last: () => heard.at(-1)! };
  };

  it('reports the focused window, and every change', async () => {
    const a = kwin.open({ captionNormal: 'first' });
    const { heard, last } = await setup();
    expect(heard).toEqual([
      [
        true,
        {
          id: a.id,
          wmClass: 'org.x.App',
          appId: 'org.x.App.desktop',
          title: 'first',
          workspace: 0,
        },
      ],
    ]);
    const code = kwin.open({ desktopFileName: '', resourceClass: 'code' });
    await until(() => last()[1]?.appId === 'code.desktop');
    a.setTitle('not focused');
    code.setTitle('new');
    await until(() => last()[1]?.title === 'new');
    expect(heard).toHaveLength(3);
    kwin.focus(kwin.open({ specialWindow: true }));
    await until(() => last()[1] === null);
    expect(last()[0]).toBe(true);
  });

  it.each([
    `a "b" 'c' \`d\` \${x}`,
    'C:\\new\\u0041 \\',
    'one\ntwo\r\n\u2028three\u2029',
    'שלום "עולם"',
    `"); workspace.activeWindow.closeWindow(); ("`,
  ])('a title arrives unchanged: %j', async (title) => {
    kwin.open({ captionNormal: title });
    const { api, last } = await setup();
    expect(last()[1]?.title).toBe(title);
    expect((await api().listWindows()).map((w) => w.title)).toEqual([title]);
  });

  it('a title that changes all the time is sent ten times a second', async () => {
    const w = kwin.open();
    const { heard } = await setup();
    const end = Date.now() + 550;
    for (let n = 0; Date.now() < end; n++) {
      w.setTitle(`${n}`);
      await new Promise((r) => setTimeout(r, 2));
    }
    expect(heard.length).toBeGreaterThan(2);
    expect(heard.length).toBeLessThan(8);
  });

  it('carries out every action', async () => {
    const a = kwin.open();
    const b = kwin.open({ skipTaskbar: true });
    const { api } = await setup();
    expect((await api().listWindows()).map((w) => w.id)).toEqual([a.id]);
    expect((await api().activeWindow())?.id).toBe(b.id);

    expect(await api().windowAction(a.id, 'maximize')).toBe(true);
    expect(a.maximized).toEqual([true, true]);
    expect(await api().windowAction(a.id, 'unmaximize')).toBe(true);
    expect(a.maximized).toEqual([false, false]);
    expect(await api().windowAction(a.id, 'fullscreen')).toBe(true);
    expect(a.fullScreen).toBe(true);
    expect(await api().windowAction(a.id, 'fullscreen')).toBe(true);
    expect(a.fullScreen).toBe(false);
    expect(await api().windowAction(a.id, 'minimize')).toBe(true);
    expect(a.minimized).toBe(true);
    expect(await api().focusWindow(a.id)).toBe(true);
    expect([a.minimized, kwin.workspace.activeWindow]).toEqual([false, a]);

    expect(await api().moveToWorkspace(a.id, 2)).toBe(true);
    expect((await api().listWindows())[0]?.workspace).toBe(2);
    expect(await api().switchWorkspace(1)).toBe(true);
    expect(kwin.workspace.currentDesktop).toBe(kwin.desktops[1]);
    expect(await api().switchWorkspace(3)).toBe(false);
    expect(await api().moveToWorkspace(a.id, 3)).toBe(false);

    expect(await api().windowAction(a.id, 'close')).toBe(true);
    expect(await api().listWindows()).toEqual([]);
    expect(await api().windowAction(a.id, 'close')).toBe(false);
    // Nothing piled up, and no file is left.
    await onlyWatcher();
    expect(readdirSync(scripts())).toEqual([]);
  });

  it('nothing that could be code gets into a script', async () => {
    kwin.open();
    const { api } = await setup();
    const before = kwin.ran.length;
    const code = '"); workspace.activeWindow.closeWindow(); ("';
    expect(await api().focusWindow(code)).toBe(false);
    expect(await api().windowAction(code, 'close')).toBe(false);
    expect(await api().windowAction(kwin.open().id, code as 'close')).toBe(false);
    expect(await api().switchWorkspace(code as unknown as number)).toBe(false);
    expect(await api().switchWorkspace(0.5)).toBe(false);
    expect(kwin.ran).toHaveLength(before);
    expect(await api().focusApp(code)).toBe(false);
    expect(kwin.ran.join()).not.toContain('activeWindow.closeWindow');
  });

  it('goes to an app, through its windows, or starts it', async () => {
    const [a, b, c] = [kwin.open(), kwin.open(), kwin.open()];
    const code = kwin.open({ desktopFileName: '', resourceClass: 'code' });
    const { api, launch } = await setup();
    const active = () => (kwin.workspace.activeWindow as { id: string }).id;
    // The one used last; an id from GNOME's app list means the same app.
    expect(await api().focusApp('org.x.App.desktop')).toBe(true);
    expect(active()).toBe(c.id);
    const seen: string[] = [];
    for (let n = 0; n < 4; n++) {
      expect(await api().cycleApp('org.x.App')).toBe(true);
      seen.push(active());
    }
    expect(seen).toEqual([a.id, b.id, c.id, a.id]);
    expect(await api().cycleApp('code.desktop')).toBe(true);
    expect(active()).toBe(code.id);
    expect(launch).not.toHaveBeenCalled();
    expect(await api().focusApp('org.x.Closed')).toBe(true);
    expect(launch).toHaveBeenCalledWith('org.x.Closed.desktop');
    expect(await api().focusApp('missing.desktop')).toBe(false);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('commands that come together all get their own answer', async () => {
    kwin.open();
    const { api } = await setup();
    const answers = await Promise.all([
      api().switchWorkspace(1),
      api().switchWorkspace(9),
      api().activeWindow(),
      api().switchWorkspace(9),
    ]);
    expect(answers).toEqual([true, false, expect.objectContaining({ title: 'A window' }), false]);
  });

  it('only KWin can report, and only with a token that is waited for', async () => {
    kwin.open();
    const { heard, part } = await setup();
    const token = /TOKEN = "(\w+)"/.exec(kwin.ran[0]!)![1]!;
    const report = (bus: dbus.MessageBus, signature: string, body: unknown[]) =>
      bus.call(
        new dbus.Message({
          destination: DAEMON_NAME,
          path: DAEMON_PATH,
          interface: DAEMON_NAME,
          member: 'Report',
          signature,
          body,
        }),
      );
    const fake = JSON.stringify({ window: { ...kwin.open(), title: 'fake' } });
    await until(() => heard.length === 2);
    // Another program, even with the right token. The answer tells it nothing.
    const other = connect();
    expect((await report(other, 'ss', [token, fake]))?.body).toEqual([]);
    expect((await report(other, 'ss', ['x', fake]))?.body).toEqual([]);
    expect((await report(other, 'u', [1]))?.body).toEqual([]);
    // KWin's own connection, but not one of our scripts, or not JSON, or not a window.
    const own = (kwin as unknown as { bus: dbus.MessageBus }).bus;
    await report(own, 'ss', ['x', fake]);
    await report(own, 'ss', [token, '{']);
    await report(own, 'ss', [token, ' '.repeat(2_000_000)]);
    expect(heard).toHaveLength(2);
    await report(own, 'ss', [token, '{"window":{"id":["x"],"title":5}}']);
    expect(heard[2]).toEqual([true, null]);
    expect(part().ok).toBe(true);
  });

  it('a message that the library cannot read does not end the daemon', async () => {
    const { heard, part } = await setup();
    const bus = connect();
    await bus.call(
      new dbus.Message({
        destination: 'org.freedesktop.DBus',
        path: '/',
        interface: 'org.freedesktop.DBus',
        member: 'GetId',
      }),
    );
    const { stream } = (bus as unknown as { _connection: { stream: Duplex } })._connection;
    const write = stream.write.bind(stream) as (data: Buffer) => boolean;
    // Says that it has a file handle, and has none.
    stream.write = ((data: Buffer) =>
      write(
        Buffer.from(data.toString('latin1').replace('g\0\x01u', 'g\0\x01h'), 'latin1'),
      )) as never;
    bus.send(
      new dbus.Message({
        destination: DAEMON_NAME,
        path: '/',
        interface: 'a.b',
        member: 'C',
        signature: 'u',
        body: [0],
      }),
    );
    await until(() => heard.at(-1)![0] === false);
    expect(part()).toEqual({ ok: false, reason: 'KWin does not answer' });
    await until(() => part().ok);
    expect(kwin.names()).toEqual([WATCHER]);
  });

  it('follows KWin through a restart', async () => {
    kwin.stop();
    const { part, heard, last } = await setup();
    expect(part()).toEqual({ ok: false, reason: 'KWin is not running' });
    for (let n = 0; n < 2; n++) {
      await kwin.start();
      kwin.open({ captionNormal: `run ${n}` });
      await until(() => part().ok);
      await until(() => last()[1]?.title === `run ${n}`);
      expect(kwin.names()).toEqual([WATCHER]);
      kwin.stop();
      await until(() => !last()[0]);
    }
    expect(heard.at(-1)).toEqual([false, null]);
    await kwin.start(); // For afterEach.
  });

  it('a late answer is never taken for the next one', async () => {
    kwin.open();
    const { api, part, heard } = await setup(150);
    const kept = api();
    kwin.hang();
    const failed = expect(kept.switchWorkspace(9)).rejects.toThrow('KWin does not answer');
    const next = expect(kept.switchWorkspace(1)).rejects.toThrow('KWin does not answer');
    await failed;
    await next;
    expect(part()).toEqual({ ok: false, reason: 'KWin does not answer' });
    kwin.wake();
    await until(() => part().ok);
    expect(await kept.switchWorkspace(2)).toBe(true);
    expect(await kept.switchWorkspace(9)).toBe(false);
    await onlyWatcher();
    expect(heard.at(-1)![0]).toBe(true);
  });

  it('finds its way when KWin gives two scripts the same number', async () => {
    kwin.addScript('users-a');
    kwin.addScript('users-b');
    kwin.addScript('users-c');
    kwin.unload('users-a');
    const w = kwin.open();
    const { api } = await setup();
    expect(await api().windowAction(w.id, 'fullscreen')).toBe(true);
    expect(w.fullScreen).toBe(true);
    await until(() => !kwin.names().some((n) => n.startsWith('controllerdeck-command')));
    await clients.pop()!.stop();
    expect(kwin.names()).toEqual(['users-b', 'users-c']);
  });

  it('cleans up after a daemon that was killed, and after itself', async () => {
    kwin.addScript('controllerdeck'); // The user's: only names we use are ours.
    kwin.addScript(WATCHER);
    kwin.addScript('controllerdeck-command');
    kwin.addScript('controllerdeck-command-2');
    const { client } = await setup();
    expect(kwin.names()).toEqual(['controllerdeck', WATCHER]);
    expect(statSync(scripts()).mode & 0o777).toBe(0o700);
    await client.stop();
    expect(kwin.names()).toEqual(['controllerdeck']);
    expect(existsSync(scripts())).toBe(false);
  });

  it('script files are only for this user', async () => {
    const modes: number[] = [];
    const run = (kwin as unknown as { run: (s: { file: string }) => void }).run.bind(kwin);
    (kwin as unknown as { run: unknown }).run = (s: { file: string }) => {
      modes.push(statSync(s.file).mode & 0o777);
      run(s);
    };
    const { api } = await setup();
    await api().listWindows();
    expect(modes).toEqual([0o600, 0o600]);
  });

  it('a second daemon leaves the scripts of the first alone', async () => {
    const first = await setup();
    const second = await setup();
    expect(second.part()).toEqual({ ok: false, reason: 'Another ControllerDeck is running' });
    await second.client.stop();
    expect(kwin.names()).toEqual([WATCHER]);
    expect(first.part().ok).toBe(true);
  });

  it('a locked screen has no windows, like on GNOME', async () => {
    const w = kwin.open();
    kwin.lock(true);
    const { api, part, heard, last } = await setup();
    const locked = { ok: false, reason: 'The PC is locked' };
    expect([part(), last()]).toEqual([locked, [false, null]]);
    kwin.lock(false);
    await until(() => last()[1]?.id === w.id);
    const kept = api();
    kwin.lock(true);
    await until(() => !last()[0]);
    await expect(kept.windowAction(w.id, 'close')).rejects.toThrow('The PC is locked');
    // Another program can't unlock it.
    const m = dbus.Message.newSignal(
      '/ScreenSaver',
      'org.freedesktop.ScreenSaver',
      'ActiveChanged',
    );
    connect().send(Object.assign(m, { signature: 'b', body: [false] }));
    await new Promise((r) => setTimeout(r, 50));
    expect(part()).toEqual(locked);
    kwin.lock(false);
    await until(() => part().ok);
    expect(heard).toHaveLength(4);
  });

  it('Plasma 5 gets a reason', async () => {
    delete kwin.workspace.windowList;
    const { part } = await setup();
    expect(part()).toEqual({ ok: false, reason: 'Window actions need Plasma 6' });
    expect(kwin.names()).toEqual([]);
  });

  it.each([
    ['kde', true],
    ['gnome', false],
    ['xfce', false],
  ])('on %s the name on the bus and the scripts are there: %s', async (desktop, there) => {
    vi.stubEnv('DBUS_SESSION_BUS_ADDRESS', address);
    vi.stubEnv('XDG_RUNTIME_DIR', dir);
    const p = createLinuxPlatform({
      log,
      desktop,
      find: () => undefined,
      run: vi.fn(async () => ({ stdout: '', exitCode: 0 })),
    });
    await p.start();
    const ask = new dbus.Message({
      destination: 'org.freedesktop.DBus',
      path: '/org/freedesktop/DBus',
      interface: 'org.freedesktop.DBus',
      member: 'NameHasOwner',
      signature: 's',
      body: [DAEMON_NAME],
    });
    expect((await connect().call(ask))?.body[0]).toBe(there);
    expect([p.windows.ok, kwin.names().length > 0]).toEqual([there, there]);
    await p.close();
    expect(kwin.names()).toEqual([]);
    vi.unstubAllEnvs();
  });
});
