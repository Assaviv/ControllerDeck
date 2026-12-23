import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LockerName } from '@controllerdeck/protocol';
import { createCompositorSession, type CompositorSessionDeps } from './compositor-session.js';
import { printOnTerminal } from './own-terminal.js';
import { createSession } from './session.js';

const log = { info: vi.fn(), warn: vi.fn() };
const ok = { stdout: '', exitCode: 0 };

/** `answer` gives the output of a program, or throws what a failed one does. */
function setup(
  answer: (cmd: string, args: readonly string[]) => string | void = () => {},
  opts: Partial<CompositorSessionDeps> & { installed?: string[] } = {},
) {
  const calls: string[][] = [];
  const run = vi.fn(async (cmd: string, args: readonly string[]) => {
    calls.push([cmd, ...args]);
    return { ...ok, stdout: answer(cmd, args) ?? '' };
  });
  const installed = opts.installed ?? ['grim', 'slurp', 'swaylock', 'hyprlock'];
  const session = createCompositorSession({
    log,
    run,
    exec: run,
    find: (name: string) => (installed.includes(name) ? `/usr/bin/${name}` : undefined),
    env: { WAYLAND_DISPLAY: 'wayland-1' },
    ...opts,
  } as CompositorSessionDeps);
  return { session, calls };
}
const inactive = (cmd: string) => {
  if (cmd === 'systemctl') throw new Error('inactive');
};

describe('locking on Sway and Hyprland', () => {
  it('starts the locker as a service of its own, and waits until it has locked', async () => {
    const { session, calls } = setup(inactive);
    await session.lock();
    expect(calls.at(-1)).toEqual([
      ...['systemd-run', '--user', '--collect', '--quiet', '--unit=controllerdeck-lock.service'],
      ...['--service-type=forking', '--setenv=WAYLAND_DISPLAY=wayland-1'],
      ...['--', '/usr/bin/swaylock', '-f'],
    ]);
  });

  it('does not start a second one', async () => {
    const { session, calls } = setup();
    await session.lock();
    expect(calls.map((c) => c[0])).toEqual(['systemctl']);
  });

  it('says so when it could not lock', async () => {
    const { session } = setup((cmd) => {
      if (cmd !== 'grim') throw new Error('exit 1');
    });
    await expect(session.lock()).rejects.toThrow('swaylock could not lock the screen');
  });

  it('hyprlock counts only when the desktop says that the screen is locked', async () => {
    let checks = 0;
    let started = false;
    const answer = (cmd: string) => {
      if (cmd === 'systemd-run') started = true;
      else if (!started) throw new Error('inactive');
    };
    const chosen = { preferredLocker: (): LockerName => 'hyprlock' };
    const { session, calls } = setup(answer, { ...chosen, locked: async () => ++checks > 1 });
    await session.lock();
    expect(checks).toBe(2);
    expect(calls.find((c) => c[0] === 'systemd-run')).toContain('/usr/bin/hyprlock');

    const ends = setup(inactive, { ...chosen, locked: async () => false });
    await expect(ends.session.lock()).rejects.toThrow('hyprlock could not lock the screen');
    // Sway can't say it, so hyprlock isn't offered there.
    expect(setup(inactive, chosen).session.lockers).toEqual(['swaylock']);
  });

  it('takes another one when the chosen one is gone, and says what to install', async () => {
    const preferredLocker = (): LockerName => 'hyprlock';
    const locked = async () => true;
    const { session, calls } = setup(inactive, {
      installed: ['swaylock'],
      preferredLocker,
      locked,
    });
    await session.lock();
    expect(calls.at(-1)).toContain('/usr/bin/swaylock');
    expect(setup(inactive, { installed: [] }).session.noLock).toBe(
      'Install swaylock to lock the screen',
    );
    expect(setup(inactive, { installed: [], locked }).session.noLock).toBe(
      'Install swaylock or hyprlock to lock the screen',
    );
    expect(session.noLock).toBeUndefined();
  });
});

describe('screenshots on Sway and Hyprland', () => {
  it('saves the area that was selected, or the screen', async () => {
    const { session, calls } = setup((cmd) => (cmd === 'slurp' ? '-10,20 300x200\n' : ''));
    await session.screenshot('interactive');
    await session.screenshot('screen');
    expect(calls).toEqual([['slurp'], ['grim', '-g', '-10,20 300x200'], ['grim']]);
  });

  it('is cancelled with slurp, and saves nothing', async () => {
    const { session, calls } = setup(() => {
      throw Object.assign(new Error('exit 1'), { stderr: 'selection cancelled\n' });
    });
    await expect(session.screenshot('interactive')).rejects.toThrow('cancelled');
    expect(calls).toEqual([['slurp']]);
  });

  it('gives grim nothing that is not an area', async () => {
    const { session, calls } = setup(() => '-o HDMI-1');
    await expect(session.screenshot('interactive')).rejects.toThrow('no area');
    expect(calls).toHaveLength(1);
  });

  it('a second press does not open slurp again', async () => {
    let done = (_: unknown) => {};
    const exec = vi.fn(async (cmd: string) => {
      if (cmd === 'slurp') await new Promise((r) => (done = r));
      return { ...ok, stdout: '0,0 1x1' };
    });
    const { session } = setup(undefined, { exec: exec as never });
    const first = session.screenshot('interactive');
    await expect(session.screenshot('interactive')).rejects.toThrow('cancelled');
    done(0);
    await first;
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it('says what is missing', () => {
    const reason = (installed: string[], env = { WAYLAND_DISPLAY: 'wayland-1' } as object) =>
      setup(undefined, { installed, env }).session.noScreenshot;
    expect(reason(['grim', 'slurp'])).toBeUndefined();
    expect(reason(['slurp'])).toBe('Install grim and slurp for screenshots');
    expect(reason(['grim'])).toEqual({ interactive: 'Install slurp to select an area' });
    expect(reason(['grim', 'slurp'], {})).toMatch(/^Start ControllerDeck again/);
  });
});

describe('a one-time code', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });
  /** A file in place of the terminal. */
  const terminal = async () => {
    dir = await mkdtemp(join(tmpdir(), 'cd-tty-'));
    const tty = join(dir, 'tty');
    await writeFile(tty, '');
    return tty;
  };
  const show = async (desktop: string | undefined, failing: string[], tty: string) => {
    const calls: string[] = [];
    const run = async (cmd: string) => {
      calls.push(cmd);
      if (failing.includes(cmd)) throw new Error('no answer');
      return ok;
    };
    const session = createSession({ log, run, exec: run, desktop, tty } as never);
    const where = await session
      .showCode('ControllerDeck pairing', 'Code: 123456')
      .catch(() => 'no');
    return { where, calls, text: await readFile(tty, 'utf8').catch(() => '') };
  };

  it('is a notification where something shows them', async () => {
    const r = await show('sway', [], await terminal());
    expect(r).toEqual({ where: 'notification', calls: ['busctl', 'notify-send'], text: '' });
  });

  it('is in the terminal when no service answers, and not in the log', async () => {
    log.info.mockClear();
    log.warn.mockClear();
    const r = await show('sway', ['busctl'], await terminal());
    expect(r.where).toBe('terminal');
    expect(r.calls).toEqual(['busctl']); // Not a notification that comes up later.
    expect(r.text).toBe('\nControllerDeck pairing\nCode: 123456\n\n');
    expect(JSON.stringify([log.info.mock.calls, log.warn.mock.calls])).not.toContain('123456');
  });

  it('fails without a terminal, as under systemd', async () => {
    expect((await show('hyprland', ['busctl'], '/nonexistent/tty')).where).toBe('no');
  });

  it('stays the same on GNOME', async () => {
    const tty = await terminal();
    expect((await show('gnome', [], tty)).calls).toEqual(['notify-send']);
    expect(await show('gnome', ['notify-send'], tty)).toMatchObject({ where: 'no', text: '' });
  });

  it('cannot send control codes to the terminal', async () => {
    const tty = await terminal();
    expect(await printOnTerminal('phone \x1b]0;x\x07\x9b2J\r', tty)).toBe(true);
    expect(await readFile(tty, 'utf8')).toBe('\nphone  ]0;x  2J \n\n');
  });
});
