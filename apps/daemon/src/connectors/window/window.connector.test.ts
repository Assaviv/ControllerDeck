import { describe, expect, it, vi } from 'vitest';
import type { WindowInfo } from '@controllerdeck/protocol';
import { testContext as createContext, testPlatform } from '../../test/platform.js';
import { SHELL_INACTIVE } from '../../platform/linux/gnome/windows.js';
import { ConnectorError } from '../define.js';
import { loadRegistry } from '../registry.js';
import type { ShellApi } from '../../platform/linux/gnome/shell.js';
import {
  appLabel,
  cycleApp,
  focusApp,
  moveToWorkspace,
  switchWorkspace,
  windowAction,
} from './window.connector.js';

// Never touches D-Bus: every connector gets a fake ShellApi.
const BIG = '18446744073709551615';
const win = (over: Partial<WindowInfo> = {}): WindowInfo => ({
  id: BIG,
  wmClass: 'Code',
  appId: 'code.desktop',
  title: 'main.ts',
  workspace: 1,
  ...over,
});

function fakeShell(over: Partial<ShellApi> = {}) {
  const shell = {
    available: true,
    activeWindow: vi.fn(async () => win()),
    listWindows: vi.fn(async () => [win()]),
    focusWindow: vi.fn(async () => true),
    focusApp: vi.fn(async () => true),
    cycleApp: vi.fn(async () => true),
    moveToWorkspace: vi.fn(async () => true),
    switchWorkspace: vi.fn(async () => true),
    windowAction: vi.fn(async () => true),
    ...over,
  };
  const ctx = createContext({
    log: { info: vi.fn(), warn: vi.fn() } as never,
    platform: testPlatform({ shell }),
  });
  return { shell, ctx };
}

const rejects = (p: Promise<unknown>, message: string) =>
  expect(p).rejects.toThrow(new ConnectorError(message));

describe('without the extension', () => {
  const connectors = [
    [focusApp, { app: 'code.desktop' }],
    [cycleApp, { app: 'code.desktop' }],
    [windowAction, { action: 'maximize' }],
    [moveToWorkspace, { workspace: 2, follow: false }],
    [switchWorkspace, { workspace: 2 }],
  ] as const;

  it.each(connectors)(
    '%s fails with a clear error before the extension was ever seen',
    async (c, p) => {
      const ctx = createContext({ log: { info: vi.fn(), warn: vi.fn() } as never });
      await rejects((c.run as (p: unknown, c: unknown) => Promise<void>)(p, ctx), SHELL_INACTIVE);
    },
  );

  it.each(connectors)('%s fails when the extension is off the bus', async (c, p) => {
    const { shell, ctx } = fakeShell({ available: false });
    await rejects((c.run as (p: unknown, c: unknown) => Promise<void>)(p, ctx), SHELL_INACTIVE);
    expect(shell.focusApp).not.toHaveBeenCalled();
    expect(shell.activeWindow).not.toHaveBeenCalled();
  });

  it('maps a failed D-Bus call to the same error', async () => {
    const { ctx } = fakeShell({
      focusApp: vi.fn(async () => {
        throw new Error('org.freedesktop.DBus.Error.ServiceUnknown');
      }),
    });
    await rejects(focusApp.run({ app: 'code.desktop' }, ctx), SHELL_INACTIVE);
  });
});

describe('window.focus-app / window.cycle-app', () => {
  it('calls FocusApp / CycleApp with the app id', async () => {
    const { shell, ctx } = fakeShell();
    await focusApp.run({ app: 'org.gnome.Ptyxis.desktop' }, ctx);
    await cycleApp.run({ app: 'code.desktop' }, ctx);
    expect(shell.focusApp).toHaveBeenCalledWith('org.gnome.Ptyxis.desktop');
    expect(shell.cycleApp).toHaveBeenCalledWith('code.desktop');
  });

  it('reports an unknown app', async () => {
    const { ctx } = fakeShell({ focusApp: vi.fn(async () => false) });
    await rejects(focusApp.run({ app: 'nope.desktop' }, ctx), 'App not found: nope.desktop');
  });

  it.each(['', 'a\nb', 'a'.repeat(257)])('rejects app %j', (app) => {
    expect(focusApp.params.safeParse({ app }).success).toBe(false);
  });

  it.each(['a b', '../x', 'x;rm'])('keeps app %j in a layout, but never sends it', async (app) => {
    expect(focusApp.params.safeParse({ app }).success).toBe(true);
    const { shell, ctx } = fakeShell();
    await rejects(focusApp.run({ app }, ctx), `App not found: ${app}`);
    await rejects(cycleApp.run({ app }, ctx), `App not found: ${app}`);
    expect(shell.focusApp).not.toHaveBeenCalled();
    expect(shell.cycleApp).not.toHaveBeenCalled();
  });

  it('offers one option per open app, labelled and sorted', async () => {
    const { ctx } = fakeShell({
      listWindows: vi.fn(async () => [
        win({ appId: 'org.gnome.Ptyxis.desktop' }),
        win({ appId: 'code.desktop' }),
        win({ appId: 'code.desktop', title: 'other' }),
        win({ appId: null }),
      ]),
    });
    expect(await focusApp.options!.app!(ctx)).toEqual([
      { value: 'code.desktop', label: 'Code' },
      { value: 'org.gnome.Ptyxis.desktop', label: 'Ptyxis' },
    ]);
  });

  it('app picker fails cleanly without the extension', async () => {
    const { ctx } = fakeShell({ available: false });
    await rejects(cycleApp.options!.app!(ctx), SHELL_INACTIVE);
  });

  it('appLabel', () => {
    expect(appLabel('firefox.desktop')).toBe('Firefox');
    expect(appLabel('org.gnome.Nautilus.desktop')).toBe('Nautilus');
    expect(appLabel('weird')).toBe('Weird');
  });
});

describe('window.action', () => {
  it('applies the action to the active window, id kept as a uint64 string', async () => {
    const { shell, ctx } = fakeShell();
    await windowAction.run({ action: 'fullscreen' }, ctx);
    expect(shell.windowAction).toHaveBeenCalledWith(BIG, 'fullscreen');
  });

  it('fails when nothing has focus', async () => {
    const { shell, ctx } = fakeShell({ activeWindow: vi.fn(async () => null) });
    await rejects(windowAction.run({ action: 'close' }, ctx), 'No active window');
    expect(shell.windowAction).not.toHaveBeenCalled();
  });

  it('only allows the known actions', () => {
    expect(windowAction.params.safeParse({ action: 'kill' }).success).toBe(false);
  });
});

describe('window.move-to-workspace', () => {
  it('moves the active window (1-based → 0-based) without following', async () => {
    const { shell, ctx } = fakeShell();
    await moveToWorkspace.run(moveToWorkspace.params.parse({ workspace: 3 }), ctx);
    expect(shell.moveToWorkspace).toHaveBeenCalledWith(BIG, 2);
    expect(shell.focusWindow).not.toHaveBeenCalled();
  });

  it('follows by activating the window', async () => {
    const { shell, ctx } = fakeShell();
    await moveToWorkspace.run({ workspace: 1, follow: true }, ctx);
    expect(shell.moveToWorkspace).toHaveBeenCalledWith(BIG, 0);
    expect(shell.focusWindow).toHaveBeenCalledWith(BIG);
  });

  it('reports a missing workspace', async () => {
    const { shell, ctx } = fakeShell({ moveToWorkspace: vi.fn(async () => false) });
    await rejects(
      moveToWorkspace.run({ workspace: 9, follow: true }, ctx),
      "Workspace 9 doesn't exist",
    );
    expect(shell.focusWindow).not.toHaveBeenCalled();
  });

  it.each([0, 11, 2.5, '2'])('rejects workspace %j', (workspace) => {
    expect(moveToWorkspace.params.safeParse({ workspace }).success).toBe(false);
  });
});

describe('window.switch-workspace', () => {
  it('switches by number', async () => {
    const { shell, ctx } = fakeShell();
    await switchWorkspace.run({ workspace: 4 }, ctx);
    expect(shell.switchWorkspace).toHaveBeenCalledWith(3);
  });

  it.each([
    ['right', 2],
    ['left', 0],
  ] as const)('switches %s of the focused window', async (direction, target) => {
    const { shell, ctx } = fakeShell(); // focused window is on workspace index 1
    await switchWorkspace.run({ direction }, ctx);
    expect(shell.switchWorkspace).toHaveBeenCalledWith(target);
  });

  it('stops at the left edge', async () => {
    const { shell, ctx } = fakeShell({ activeWindow: vi.fn(async () => win({ workspace: 0 })) });
    await rejects(switchWorkspace.run({ direction: 'left' }, ctx), 'No workspace to the left');
    expect(shell.switchWorkspace).not.toHaveBeenCalled();
  });

  it('needs a focused window for left/right', async () => {
    const { ctx } = fakeShell({ activeWindow: vi.fn(async () => null) });
    await rejects(
      switchWorkspace.run({ direction: 'right' }, ctx),
      'Focus a window first to switch left or right',
    );
  });

  it.each([{}, { workspace: 1, direction: 'left' }, { direction: 'up' }, { workspace: 0 }])(
    'rejects %j',
    (p) => {
      expect(switchWorkspace.params.safeParse(p).success).toBe(false);
    },
  );
});

describe('catalog', () => {
  it('registers all five with an app-picker on the app field', async () => {
    const registry = await loadRegistry();
    const entries = registry.catalog().filter((e) => e.id.startsWith('window.'));
    expect(entries.map((e) => e.id).sort()).toEqual([
      'window.action',
      'window.cycle-app',
      'window.focus-app',
      'window.move-to-workspace',
      'window.switch-workspace',
    ]);
    const focus = entries.find((e) => e.id === 'window.focus-app')!;
    expect(focus.optionFields).toEqual(['app']);
    expect(focus.paramsSchema).toMatchObject({
      properties: { app: { 'x-widget': 'app-picker' } },
    });
    expect(entries.find((e) => e.id === 'window.switch-workspace')!.paramsSchema).toMatchObject({
      type: 'object',
    });
  });
});
