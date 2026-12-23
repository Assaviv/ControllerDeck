import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { barePlatform, testPlatform } from '../test/platform.js';
import { createPlatform, desktopName, need, platformInfo, PART_NAMES } from './index.js';
import type { ShellApi } from './linux/gnome/shell.js';

const log = { info: vi.fn(), warn: vi.fn() };

describe('choosing the platform', () => {
  it.each([
    [{ XDG_CURRENT_DESKTOP: 'GNOME' }, 'gnome'],
    [{ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }, 'gnome'],
    [{ XDG_CURRENT_DESKTOP: 'GNOME-Classic:GNOME' }, 'gnome'],
    [{ XDG_CURRENT_DESKTOP: 'KDE' }, 'kde'],
    [{ XDG_CURRENT_DESKTOP: 'Fedora:KDE' }, 'kde'],
    [{ XDG_CURRENT_DESKTOP: 'X-Cinnamon:Other' }, 'x-cinnamon'],
    [{ XDG_CURRENT_DESKTOP: 'KDE', CONTROLLERDECK_DESKTOP: 'gnome' }, 'gnome'],
    [{}, undefined],
  ])('%j → %s', (env, desktop) => {
    expect(desktopName(env)).toBe(desktop);
  });

  it('an unknown desktop gets the Linux parts without windows', async () => {
    const p = createPlatform({ log, find: () => '/usr/bin/x' }, 'linux', {
      XDG_CURRENT_DESKTOP: 'XFCE',
    });
    expect([p.id, p.desktop]).toEqual(['linux', 'xfce']);
    expect(p.windows).toEqual({
      ok: false,
      reason: 'Window actions are not available on this desktop',
    });
    expect(p.audio.ok && p.media.ok && p.apps.ok).toBe(true);
    await p.start(); // Connects to nothing.
    p.close();
  });

  it('without a desktop name it still waits for the GNOME extension', () => {
    const p = createPlatform({ log }, 'linux', {});
    expect(p.windows).toEqual({ ok: false, reason: 'GNOME extension not active' });
  });

  it('KDE waits for KWin, and its own terminal comes first', () => {
    const p = createPlatform({ log, find: (n) => `/usr/bin/${n}` }, 'linux', {
      XDG_CURRENT_DESKTOP: 'KDE',
    });
    expect(p.windows).toEqual({ ok: false, reason: 'KWin is not running' });
    expect(p.terminal.ok && p.terminal.api.installed.slice(0, 2)).toEqual(['konsole', 'ptyxis']);
    const none = createPlatform({ log, find: () => undefined }, 'linux', {
      XDG_CURRENT_DESKTOP: 'KDE',
    });
    expect(none.terminal).toEqual({
      ok: false,
      reason: 'No terminal found (install konsole)',
    });
  });

  it('refuses a system without an implementation', () => {
    expect(() => createPlatform({ log }, 'win32')).toThrow('does not support win32');
  });
});

describe('parts', () => {
  it('are read on use: a tool that is installed later is found', () => {
    const installed = new Set<string>();
    const p = testPlatform({ find: (n) => (installed.has(n) ? `/usr/bin/${n}` : undefined) });
    expect(p.audio).toEqual({ ok: false, reason: 'wpctl is not installed' });
    expect(p.terminal).toEqual({
      ok: false,
      reason: 'No terminal found (install ptyxis or gnome-terminal)',
    });
    installed.add('wpctl').add('gnome-terminal');
    expect(p.audio.ok && p.terminal.ok).toBe(true);
  });

  it('keys and pointer follow ydotoold', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cd-plat-'));
    vi.stubEnv('YDOTOOL_SOCKET', join(dir, 'sock'));
    let ydotool: string | undefined = '/usr/bin/ydotool';
    const p = testPlatform({ find: (n) => (n === 'ydotool' ? ydotool : n) });
    const off = { ok: false, reason: 'ydotoold not running' };
    expect([p.keys, p.pointer]).toEqual([off, off]);
    ydotool = undefined;
    const none = { ok: false, reason: 'ydotool not installed' };
    expect([p.keys, p.pointer]).toEqual([none, none]);
    const server = createServer();
    await new Promise<void>((r) => server.listen(join(dir, 'sock'), r));
    expect(p.pointer.ok).toBe(true);
    expect(p.keys).toEqual(none);
    await new Promise((r) => server.close(r));
    expect(p.pointer).toEqual(none);
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it('an old ydotool is too old for keys and pointer, whatever else is wrong', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cd-plat-'));
    const path = join(dir, 'ydotool');
    const p = testPlatform({ find: (n) => (n === 'ydotool' ? path : n) });
    vi.stubEnv('YDOTOOL_SOCKET', join(dir, 'sock'));
    await writeFile(path, '\x7fELF /tmp/.ydotool_socket');
    const old = { ok: false, reason: 'ydotool is too old (needs 1.x)' };
    expect([p.keys, p.pointer]).toEqual([old, old]);
    // Replaced by a new one, without a restart.
    await writeFile(path, '\x7fELF YDOTOOL_SOCKET %s/.ydotool_socket');
    expect(p.keys).toEqual({ ok: false, reason: 'ydotoold not running' });
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it('a kept windows api refuses to call an extension that is gone', async () => {
    const shell = { available: true, focusWindow: vi.fn(async () => true) };
    const p = testPlatform({ shell: shell as unknown as ShellApi });
    const kept = need(p.windows);
    expect(await kept.focusWindow('1')).toBe(true);
    shell.available = false;
    expect(p.windows.ok).toBe(false);
    await expect(kept.focusWindow('1')).rejects.toThrow('GNOME extension not active');
    expect(shell.focusWindow).toHaveBeenCalledTimes(1);
  });

  it('the status panel gets every missing part with its reason', () => {
    const info = platformInfo(barePlatform());
    expect(info).toMatchObject({ id: 'linux', desktop: 'gnome' });
    expect(info.missing.map((m) => m.part)).toEqual(PART_NAMES);
    expect(info.missing[0]).toEqual({ part: 'apps', reason: 'No apps here' });
  });

  it('reads this PC without starting anything', () => {
    const run = vi.fn();
    const nothing = { run, pipe: run, follow: run } as never;
    platformInfo(createPlatform({ log, ...(nothing as object) }, 'linux'));
    expect(run).not.toHaveBeenCalled();
  });
});
