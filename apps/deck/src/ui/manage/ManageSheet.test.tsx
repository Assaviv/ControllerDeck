// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ClientMessage, Config, ServerMessage, TerminalName } from '@controllerdeck/protocol';

vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => {} }));

const { initConfigSync } = await import('../../state/config');
const { initCatalogSync } = await import('../../state/catalog');
const { ManageSheet } = await import('./ManageSheet');
const { configCounts, parseImport } = await import('./backup');
const { connectionStore } = await import('../../net/connection');
const { isPcBrowser } = await import('../PairingScreen');

const config: Config = {
  version: 1,
  rev: 7,
  activeProfileId: 'p',
  profiles: [
    {
      id: 'p',
      name: 'P',
      pages: [
        {
          id: 'main',
          name: 'Main',
          grid: { cols: 2, rows: 2 },
          tiles: [
            { id: 't', type: 'button', pos: { x: 0, y: 0, w: 1, h: 1 }, label: 'Go', props: {} },
          ],
        },
      ],
    },
  ],
  contextRules: [],
  settings: {},
};

/** Two profiles, three pages, two tiles. */
const bigger = (): Config => {
  const c = structuredClone(config);
  c.rev = 2;
  c.profiles[0]!.pages.push({ id: 'two', name: 'Two', grid: { cols: 2, rows: 2 }, tiles: [] });
  c.profiles.push({
    id: 'q',
    name: 'Q',
    pages: [
      {
        id: 'q1',
        name: 'Q1',
        grid: { cols: 2, rows: 2 },
        tiles: [
          { id: 'u', type: 'button', pos: { x: 1, y: 1, w: 1, h: 1 }, label: 'U', props: {} },
        ],
      },
    ],
  });
  return c;
};

// The app's config store, fed by a fake socket.
const putSent: ClientMessage[] = [];
let deliverConfig: (m: ServerMessage) => void = () => {};
const store = initConfigSync({
  send: (m) => {
    putSent.push(m);
    return true;
  },
  onMessage: (fn) => {
    deliverConfig = fn;
    return () => {};
  },
  onState: () => () => {},
});
initCatalogSync({ send: () => true, onMessage: () => () => {} });

/** The sheet's own link to the PC. */
function fakeLink() {
  const sent: ClientMessage[] = [];
  let listener: (m: ServerMessage) => void = () => {};
  return {
    sent,
    deliver: (m: ServerMessage) => act(() => listener(m)),
    link: {
      send: (m: ClientMessage) => {
        sent.push(m);
        return true;
      },
      onMessage: (fn: (m: ServerMessage) => void) => {
        listener = fn;
        return () => {};
      },
    },
  };
}

async function pickFile(text: string, name = 'config.json') {
  const input = screen.getByLabelText('Config file to import') as HTMLInputElement;
  const file = new File([text], name, { type: 'application/json' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    fireEvent.change(input);
    await new Promise((r) => setTimeout(r, 0));
  });
}

afterEach(cleanup);

describe('ManageSheet (03/07)', () => {
  it('asks for health, devices and history, and shows the PC status', () => {
    act(() => deliverConfig({ type: 'config', config }));
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    expect(f.sent.map((m) => m.type)).toEqual(['health.get', 'devices.list', 'history.list']);
    f.deliver({
      type: 'health',
      adb: [{ serial: 'R5C', state: 'device', model: 'Pixel_8', reverse: true }],
      ydotoold: false,
      shellExtension: true,
    });
    const health = screen.getByTestId('health').textContent!;
    expect(health).toMatch(/adb: Pixel_8/);
    expect(health).toMatch(/ydotoold not running/);
    expect(health).toMatch(/GNOME extension present/);
  });

  it('says which parts of the PC are missing, each once', () => {
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    const base = { type: 'health' as const, adb: [], ydotoold: false, shellExtension: false };
    const lines = () => [...screen.getByTestId('health').children].map((li) => li.textContent);
    const missing = [
      { part: 'keys', reason: 'ydotoold not running' },
      { part: 'pointer', reason: 'ydotoold not running' },
      { part: 'windows', reason: 'GNOME extension not active' },
      { part: 'brightness', reason: 'brightnessctl is not installed' },
    ];
    f.deliver({ ...base, platform: { id: 'linux', desktop: 'gnome', missing } });
    expect(lines()).toEqual([
      'adb: no phone connected',
      'ydotoold not running',
      'GNOME extension not available',
      'Brightness: brightnessctl is not installed',
    ]);
    // Another desktop has no such extension.
    const windows = { part: 'windows', reason: 'Not available on this desktop' };
    f.deliver({ ...base, platform: { id: 'linux', desktop: 'kde', missing: [windows] } });
    expect(lines().slice(2)).toEqual(['Windows: Not available on this desktop']);
  });

  it('says that ydotool is too old, and what a phone without permission needs', () => {
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    const reason = 'ydotool is too old (needs 1.x)';
    const missing = ['keys', 'pointer'].map((part) => ({ part, reason }));
    const adb = [{ serial: 'R5C', state: 'no permissions', reverse: false }];
    const health = { type: 'health' as const, adb, ydotoold: false, shellExtension: true };
    const lines = () => [...screen.getByTestId('health').children].map((li) => li.textContent);
    f.deliver({ ...health, platform: { id: 'linux', missing, usbRules: 'android-udev' } });
    expect(lines()).toEqual([
      'adb: no permission to use the phone. Install android-udev on the PC, then plug the phone in again.',
      reason,
      'GNOME extension present',
    ]);
    f.deliver({ ...health, platform: { id: 'linux', missing } });
    expect(lines()[0]).toContain('The PC needs a udev rule for it');
  });

  it('chooses the terminal from those installed', () => {
    act(() => deliverConfig({ type: 'config.updated', config }));
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    const base = { type: 'health' as const, adb: [], ydotoold: true, shellExtension: true };
    const health = (terminals: TerminalName[]) =>
      f.deliver({ ...base, platform: { id: 'linux', missing: [], terminals } });
    health(['kgx']);
    expect(screen.queryByLabelText('Terminal to open')).toBeNull(); // nothing to choose
    health(['ptyxis', 'kgx']);
    const select = screen.getByLabelText<HTMLSelectElement>('Terminal to open');
    expect([...select.options].map((o) => o.text)).toEqual([
      'Automatic (Ptyxis)',
      'Ptyxis',
      'GNOME Console',
    ]);
    fireEvent.change(select, { target: { value: 'kgx' } });
    expect(putSent.at(-1)).toMatchObject({ config: { settings: { terminal: 'kgx' } } });
    act(() => deliverConfig({ type: 'config.ok', rev: config.rev + 1 }));
    // Uninstalled since.
    health(['ptyxis']);
    expect(screen.getByText(/GNOME Console is not installed. Ptyxis opens instead/)).toBeTruthy();
    fireEvent.change(select, { target: { value: '' } });
    const last = putSent.at(-1) as { config: Config };
    expect(last.config.settings.terminal).toBeUndefined();
    act(() => deliverConfig({ type: 'config.ok', rev: config.rev + 2 }));
    act(() => deliverConfig({ type: 'config.updated', config }));
  });

  it('chooses the lock command where the desktop has none of its own', () => {
    act(() => deliverConfig({ type: 'config.updated', config }));
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    const base = { type: 'health' as const, adb: [], ydotoold: true, shellExtension: false };
    f.deliver({ ...base, platform: { id: 'linux', desktop: 'gnome', missing: [] } });
    expect(screen.queryByText('Lock command')).toBeNull();
    const platform = { id: 'linux', desktop: 'hyprland', missing: [] };
    f.deliver({ ...base, platform: { ...platform, lockers: ['swaylock', 'hyprlock'] } });
    const select = screen.getByLabelText<HTMLSelectElement>('Program that locks the screen');
    fireEvent.change(select, { target: { value: 'hyprlock' } });
    expect(putSent.at(-1)).toMatchObject({ config: { settings: { locker: 'hyprlock' } } });
    act(() => deliverConfig({ type: 'config.ok', rev: config.rev + 1 }));
    act(() => deliverConfig({ type: 'config.updated', config }));
  });

  it('lists devices and revokes one after a confirm; revoking itself warns it must pair again', () => {
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    f.deliver({
      type: 'devices',
      devices: [
        {
          deviceId: 'pc',
          name: 'PC browser',
          createdAt: '2026-12-01T10:00:00.000Z',
          lastSeen: '2026-12-22T10:00:00.000Z',
          connected: true,
          current: true,
        },
        {
          deviceId: 'ph',
          name: 'Android phone',
          createdAt: '2026-12-01T10:00:00.000Z',
          lastSeen: '2026-12-20T10:00:00.000Z',
          connected: false,
          current: false,
        },
      ],
    });
    expect(screen.getAllByTestId('device')).toHaveLength(2);
    expect(screen.getByText('this device')).toBeTruthy();
    expect(screen.getByLabelText('not connected')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke Android phone' }));
    expect(f.sent.some((m) => m.type === 'devices.revoke')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    expect(f.sent.at(-1)).toEqual({ type: 'devices.revoke', deviceId: 'ph' });

    fireEvent.click(screen.getByRole('button', { name: 'Revoke PC browser' }));
    expect(screen.getByText(/This device will have to pair again/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(f.sent.filter((m) => m.type === 'devices.revoke')).toHaveLength(1);
  });

  it('rejects an invalid import with the reason, and sends nothing', async () => {
    act(() => deliverConfig({ type: 'config.updated', config }));
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    const before = putSent.length;
    await pickFile('{"version": 1, "profiles": []}', 'broken.json');
    expect(screen.getByRole('alert').textContent).toMatch(/^broken\.json: Not a valid/);
    await pickFile('not json');
    expect(screen.getByRole('alert').textContent).toMatch(/not a JSON file/);
    expect(screen.queryByTestId('replace-preview')).toBeNull();
    expect(putSent.length).toBe(before);
  });

  it('imports a valid file: a before/after summary, then a put with the PC’s rev', async () => {
    act(() => deliverConfig({ type: 'config.updated', config }));
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    await pickFile(JSON.stringify(bigger()));
    const preview = screen.getByTestId('replace-preview');
    const cells = [...preview.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent),
    );
    expect(cells).toEqual([
      ['Profiles', '1', '2'],
      ['Pages', '1', '3'],
      ['Tiles', '1', '2'],
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Replace config' }));
    expect(putSent.at(-1)).toEqual({ type: 'config.put', config: bigger(), expectedRev: 7 });
    // The PC refuses it (e.g. a folder that doesn't exist there): the reason is shown.
    act(() => deliverConfig({ type: 'config.invalid', error: 'tile u: folder not found' }));
    expect(screen.getByText(/Not saved: tile u: folder not found/)).toBeTruthy();
  });

  it('restores a history version through the same summary and put', () => {
    act(() => deliverConfig({ type: 'config.updated', config }));
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    f.deliver({
      type: 'history',
      entries: [
        { rev: 6, savedAt: '2026-12-22T10:00:00.000Z' },
        { rev: 5, savedAt: '2026-12-21T10:00:00.000Z' },
      ],
    });
    expect(screen.getAllByTestId('history-entry')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Restore rev 5' }));
    expect(f.sent.at(-1)).toEqual({ type: 'history.get', rev: 5 });
    const old = { ...bigger(), rev: 5 };
    f.deliver({ type: 'history.version', rev: 5, config: old });
    expect(screen.getByText('Restore the version saved as rev 5?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Replace config' }));
    expect(putSent.at(-1)).toEqual({ type: 'config.put', config: old, expectedRev: 7 });
    act(() => {
      deliverConfig({ type: 'config.updated', config: { ...old, rev: 8 } });
      deliverConfig({ type: 'config.ok', rev: 8 });
    });
    expect(screen.getByText('Config replaced.')).toBeTruthy();
    expect(screen.queryByTestId('replace-preview')).toBeNull();
    // The history is asked again (it gained the replaced version).
    expect(f.sent.at(-1)).toEqual({ type: 'history.list' });
    expect(store.getState().config?.rev).toBe(8);
  });

  it('exports the PC config as config.json', () => {
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    const saved = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Export config\.json/ }));
    expect(create).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('config.json');
    expect(revoke).toHaveBeenCalledWith('blob:x');
    click.mockRestore();
    Object.assign(URL, saved);
  });
});

describe('Bluetooth (06/04)', () => {
  const withBluetooth = (on: boolean): Config => ({ ...config, settings: { bluetooth: on } });
  const health = (bluetooth?: 'waiting' | 'adapter-off'): ServerMessage => ({
    type: 'health',
    adb: null,
    ydotoold: true,
    shellExtension: true,
    bluetooth,
  });
  const toggle = () => screen.getByRole('switch', { name: 'Allow Bluetooth connections' });
  const text = () => screen.getByTestId('bluetooth-state').textContent;
  afterEach(() => connectionStore.setState({ active: null }));

  it('turns it on, and says what is wrong on the PC', () => {
    act(() => deliverConfig({ type: 'config.updated', config }));
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    f.deliver(health());
    expect(text()).toMatch(/^Off/);
    fireEvent.click(toggle());
    expect(putSent.at(-1)).toMatchObject({
      type: 'config.put',
      config: { settings: { bluetooth: true } },
    });
    expect(text()).toMatch(/checking the PC/);
    act(() => {
      deliverConfig({ type: 'config.updated', config: { ...withBluetooth(true), rev: 8 } });
      deliverConfig({ type: 'config.ok', rev: 8 });
    });
    f.deliver(health('adapter-off'));
    expect(text()).toMatch(/Turn it on in the PC’s Settings/);
  });

  it('on Bluetooth itself: warns first; the disconnect that follows is not an error', () => {
    act(() => deliverConfig({ type: 'config.updated', config: withBluetooth(true) }));
    connectionStore.setState({ active: 'bluetooth' });
    const f = fakeLink();
    const onBluetoothOff = vi.fn();
    render(<ManageSheet link={f.link} onClose={() => {}} onBluetoothOff={onBluetoothOff} />);
    f.deliver(health('waiting'));
    const before = putSent.length;
    fireEvent.click(toggle());
    expect(screen.getByText(/will disconnect and need the cable/)).toBeTruthy();
    expect(putSent).toHaveLength(before);
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(putSent.at(-1)).toMatchObject({ config: { settings: { bluetooth: false } } });
    expect(onBluetoothOff).toHaveBeenCalledOnce();
    act(() => store.getState().disconnected());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(store.getState().config?.settings.bluetooth).toBe(false);
  });

  it('shows how each device is connected, and warns when another phone is on Bluetooth', () => {
    act(() => deliverConfig({ type: 'config.updated', config: withBluetooth(true) }));
    const f = fakeLink();
    render(<ManageSheet link={f.link} onClose={() => {}} />);
    const device = (name: string, patch: object) => ({
      deviceId: name,
      name,
      createdAt: '2026-12-01T10:00:00.000Z',
      lastSeen: '2026-12-22T10:00:00.000Z',
      connected: true,
      current: false,
      ...patch,
    });
    f.deliver({
      type: 'devices',
      devices: [
        device('PC browser', {}),
        device('Phone A', { bluetooth: true }),
        device('Phone B', {}),
        device('Phone C', { connected: false }),
      ],
    });
    const rows = screen.getAllByTestId('device').map((d) => d.textContent!);
    expect(rows.map((r) => /By (Bluetooth|cable)/.exec(r)?.[1])).toEqual([
      undefined,
      'Bluetooth',
      'cable',
      undefined,
    ]);
    fireEvent.click(toggle());
    expect(screen.getByText(/^A phone is connected by Bluetooth/)).toBeTruthy();
  });
});

describe('backup helpers', () => {
  it('counts profiles, pages and tiles', () => {
    expect(configCounts(bigger())).toEqual({ profiles: 2, pages: 3, tiles: 2 });
  });

  it('names the tile whose action settings do not fit its connector', () => {
    const c = structuredClone(config);
    c.profiles[0]!.pages[0]!.tiles[0]!.action = { connector: 'web.nope', params: {} };
    expect(parseImport(JSON.stringify(c), () => undefined)).toEqual({
      ok: false,
      error: '“Go” has invalid settings: This action is not available on the PC',
    });
    // Without a catalog the PC checks actions on put.
    expect(parseImport(JSON.stringify(c), null)).toMatchObject({ ok: true });
  });
});

describe('pairing label', () => {
  it('a desktop browser pairs as "PC browser", a phone does not', () => {
    expect(isPcBrowser('Mozilla/5.0 (X11; Linux x86_64) Chrome/131 Safari/537.36')).toBe(true);
    expect(isPcBrowser('Mozilla/5.0 (Linux; Android 15; Pixel 8) Mobile Safari/537.36')).toBe(
      false,
    );
  });
});
