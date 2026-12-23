// Integration test on a *private* dbus-daemon (never the user's session bus):
// a mock org.controllerdeck.Shell is exported with dbus-next, and the real
// transport + ShellClient follow it. Skipped when dbus-daemon isn't installed.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import dbus from 'dbus-next';
import { ContextStore } from '../../../context/store.js';
import { sendBroken } from '../../../test/broken-message.js';
import { testContext as createContext, testPlatform } from '../../../test/platform.js';
import {
  focusApp,
  moveToWorkspace,
  windowAction,
} from '../../../connectors/window/window.connector.js';
import { createDbusTransport, SHELL_IFACE, SHELL_NAME, SHELL_PATH, ShellClient } from './shell.js';

const hasDbusDaemon = spawnSync('dbus-daemon', ['--version']).status === 0;
const log = { info: vi.fn(), warn: vi.fn() };

class MockShell extends dbus.interface.Interface {
  active = 'null';
  GetActiveWindow(): string {
    return this.active;
  }
  ActiveWindowChanged(json: string): string {
    return json;
  }
}
MockShell.configureMembers({
  methods: { GetActiveWindow: { inSignature: '', outSignature: 's' } },
  signals: { ActiveWindowChanged: { signature: 's' } },
});

/** Records the action calls instead of touching any window. */
class MockActions extends MockShell {
  calls: unknown[][] = [];
  ListWindows(): string {
    return `[${this.active}]`;
  }
  FocusWindow(id: bigint): boolean {
    this.calls.push(['FocusWindow', id]);
    return true;
  }
  FocusApp(appId: string): boolean {
    this.calls.push(['FocusApp', appId]);
    return appId !== 'missing.desktop';
  }
  MoveToWorkspace(id: bigint, ws: number): boolean {
    this.calls.push(['MoveToWorkspace', id, ws]);
    return true;
  }
  WindowAction(id: bigint, action: string): boolean {
    this.calls.push(['WindowAction', id, action]);
    return true;
  }
}
MockActions.configureMembers({
  methods: {
    GetActiveWindow: { inSignature: '', outSignature: 's' },
    ListWindows: { inSignature: '', outSignature: 's' },
    FocusWindow: { inSignature: 't', outSignature: 'b' },
    FocusApp: { inSignature: 's', outSignature: 'b' },
    MoveToWorkspace: { inSignature: 'ti', outSignature: 'b' },
    WindowAction: { inSignature: 'ts', outSignature: 'b' },
  },
  signals: { ActiveWindowChanged: { signature: 's' } },
});

const waitFor = async (pred: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe.skipIf(!hasDbusDaemon)('ShellClient on a private bus', () => {
  let daemon: ChildProcess;
  let address: string;
  beforeAll(async () => {
    daemon = spawn('dbus-daemon', ['--session', '--nofork', '--print-address=1'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    address = await new Promise<string>((resolve) =>
      daemon.stdout!.once('data', (d: Buffer) => resolve(d.toString().trim())),
    );
  });
  afterAll(() => {
    daemon.kill();
  });

  it('follows the extension appearing, signalling, vanishing and returning', async () => {
    const store = new ContextStore();
    const client = new ShellClient({
      store,
      log,
      transport: () => createDbusTransport(dbus.sessionBus({ busAddress: address })),
    });
    await client.start();
    expect(store.available).toBe(false);

    // Extension comes up.
    const svcBus = dbus.sessionBus({ busAddress: address });
    const mock = new MockShell(SHELL_IFACE);
    mock.active =
      '{"id":9007199254740993,"wmClass":"org.gnome.Ptyxis","appId":"org.gnome.Ptyxis.desktop","title":"~","workspace":0}';
    svcBus.export(SHELL_PATH, mock);
    await svcBus.requestName(SHELL_NAME, 0);
    await waitFor(() => store.available);
    // 2^53 + 1: precision kept.
    expect(store.message().window?.id).toBe('9007199254740993');

    // Focus change signal.
    const t0 = Date.now();
    mock.ActiveWindowChanged(
      '{"id":5,"wmClass":"Code","appId":"code.desktop","title":"x.ts","workspace":1}',
    );
    await waitFor(() => store.message().window?.wmClass === 'Code');
    expect(Date.now() - t0).toBeLessThan(200);

    mock.ActiveWindowChanged('null');
    await waitFor(() => store.message().window === null);
    expect(store.available).toBe(true);

    // Extension disabled.
    await svcBus.releaseName(SHELL_NAME);
    await waitFor(() => !store.available);

    // Re-enabled.
    mock.active =
      '{"id":6,"wmClass":"firefox","appId":"firefox.desktop","title":"t","workspace":0}';
    await svcBus.requestName(SHELL_NAME, 0);
    await waitFor(() => store.message().window?.wmClass === 'firefox');

    client.stop();
    svcBus.disconnect();
  });

  it('a message that the library cannot read does not end the daemon', async () => {
    const svcBus = dbus.sessionBus({ busAddress: address });
    const mock = new MockShell(SHELL_IFACE);
    mock.active =
      '{"id":6,"wmClass":"firefox","appId":"firefox.desktop","title":"t","workspace":0}';
    svcBus.export(SHELL_PATH, mock);
    await svcBus.requestName(SHELL_NAME, 0);
    const buses: dbus.MessageBus[] = [];
    const store = new ContextStore();
    const client = new ShellClient({
      store,
      log,
      transport: () => {
        buses.push(dbus.sessionBus({ busAddress: address }));
        return createDbusTransport(buses.at(-1));
      },
    });
    await client.start();
    expect(store.available).toBe(true);

    await sendBroken(svcBus, (buses[0] as unknown as { name: string }).name);
    await waitFor(() => !store.available);
    // It connects again by itself, and follows the focused window as before.
    await waitFor(() => store.available, 4000);
    expect(buses).toHaveLength(2);
    mock.ActiveWindowChanged('null');
    await waitFor(() => store.message().window === null);

    client.stop();
    svcBus.disconnect();
  });

  it('window connectors reach the extension with exact uint64 ids', async () => {
    const svcBus = dbus.sessionBus({ busAddress: address });
    const mock = new MockActions(SHELL_IFACE);
    // 2^64 - 1: the largest id Mutter could hand out.
    mock.active =
      '{"id":18446744073709551615,"wmClass":"Code","appId":"code.desktop","title":"x","workspace":0}';
    svcBus.export(SHELL_PATH, mock);
    await svcBus.requestName(SHELL_NAME, 0);

    const shell = new ShellClient({
      store: new ContextStore(),
      log,
      transport: () => createDbusTransport(dbus.sessionBus({ busAddress: address })),
    });
    await shell.start();
    expect(shell.available).toBe(true);
    const ctx = createContext({
      log: { info: vi.fn(), warn: vi.fn() } as never,
      platform: testPlatform({ shell }),
    });

    expect(await focusApp.options!.app!(ctx)).toEqual([{ value: 'code.desktop', label: 'Code' }]);
    await focusApp.run({ app: 'code.desktop' }, ctx);
    await expect(focusApp.run({ app: 'missing.desktop' }, ctx)).rejects.toThrow('App not found');
    await windowAction.run({ action: 'maximize' }, ctx);
    await moveToWorkspace.run({ workspace: 3, follow: true }, ctx);
    const max = 18446744073709551615n;
    expect(mock.calls).toEqual([
      ['FocusApp', 'code.desktop'],
      ['FocusApp', 'missing.desktop'],
      ['WindowAction', max, 'maximize'],
      ['MoveToWorkspace', max, 2],
      ['FocusWindow', max],
    ]);

    // Extension gone: a clear error, no crash.
    await svcBus.releaseName(SHELL_NAME);
    await waitFor(() => !shell.available);
    await expect(focusApp.run({ app: 'code.desktop' }, ctx)).rejects.toThrow(
      'GNOME extension not active',
    );

    shell.stop();
    svcBus.disconnect();
  });
});
