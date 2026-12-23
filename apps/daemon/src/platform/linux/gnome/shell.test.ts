import { describe, expect, it, vi } from 'vitest';
import { ServerMessage } from '@controllerdeck/protocol';
import { ContextStore } from '../../../context/store.js';
import { parseWindowJson, ShellClient, type ShellTransport } from './shell.js';

const log = { info: vi.fn(), warn: vi.fn() };
const PTYXIS =
  '{"id":2741118878,"wmClass":"org.gnome.Ptyxis","appId":"org.gnome.Ptyxis.desktop","title":"~/code","workspace":0}';
const CODE = '{"id":7,"wmClass":"Code","appId":"code.desktop","title":"main.ts","workspace":1}';

function fakeTransport(opts: { owner?: boolean; active?: string } = {}) {
  let ownerCb: (o: boolean) => void = () => {};
  let signalCb: (j: string) => void = () => {};
  let errorCb: (e: Error) => void = () => {};
  const state = { owner: opts.owner ?? true, active: opts.active ?? PTYXIS };
  const t: ShellTransport = {
    onOwnerChanged: (cb) => (ownerCb = cb),
    hasOwner: async () => state.owner,
    onActiveWindowChanged: (cb) => (signalCb = cb),
    getActiveWindow: vi.fn(async () => {
      if (!state.owner) throw new Error('org.freedesktop.DBus.Error.ServiceUnknown');
      return state.active;
    }),
    listWindows: vi.fn(async () => `[${PTYXIS},${CODE}]`),
    call: vi.fn(async () => true),
    onError: (cb) => (errorCb = cb),
    close: vi.fn(),
  };
  return {
    t,
    state,
    signal: (j: string) => signalCb(j),
    owner: (o: boolean) => {
      state.owner = o;
      ownerCb(o);
    },
    error: (e: Error) => errorCb(e),
  };
}

async function setup(opts?: Parameters<typeof fakeTransport>[0]) {
  const fake = fakeTransport(opts);
  const store = new ContextStore();
  const changes: unknown[] = [];
  store.on('change', (m) => changes.push(m));
  const client = new ShellClient({ store, log, transport: async () => fake.t });
  await client.start();
  return { fake, store, changes, client };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('parseWindowJson', () => {
  it('parses a window and keeps the uint64 id exact as a string', () => {
    const big = PTYXIS.replace('2741118878', '18446744073709551615');
    expect(parseWindowJson(big)).toEqual({
      id: '18446744073709551615',
      wmClass: 'org.gnome.Ptyxis',
      appId: 'org.gnome.Ptyxis.desktop',
      title: '~/code',
      workspace: 0,
    });
  });

  it('treats null and the empty error fallback as "no focus"', () => {
    expect(parseWindowJson('null')).toBeNull();
    expect(parseWindowJson('')).toBeNull();
  });

  it('rejects malformed payloads', () => {
    expect(parseWindowJson('{oops')).toBeUndefined();
    expect(parseWindowJson('{"id":1}')).toBeUndefined();
    expect(parseWindowJson('[1,2]')).toBeUndefined();
  });

  it('accepts null wmClass/appId and truncates huge titles', () => {
    const w = parseWindowJson(
      JSON.stringify({ id: 1, wmClass: null, appId: null, title: 'x'.repeat(5000), workspace: -1 }),
    );
    expect(w?.wmClass).toBeNull();
    expect(w?.title).toHaveLength(1024);
  });
});

describe('ShellClient', () => {
  it('reads the active window on start and produces a valid context message', async () => {
    const { store, changes } = await setup();
    expect(store.available).toBe(true);
    expect(changes).toHaveLength(1);
    expect(ServerMessage.safeParse(changes[0]).success).toBe(true);
    expect(store.message().window?.id).toBe('2741118878');
  });

  it('follows signals, handles null focus, and dedupes', async () => {
    const { fake, store, changes } = await setup();
    fake.signal(PTYXIS); // same as start: no broadcast
    expect(changes).toHaveLength(1);
    fake.signal(CODE);
    expect(store.message().window?.wmClass).toBe('Code');
    fake.signal('null');
    expect(store.message()).toEqual({ type: 'context', shellAvailable: true, window: null });
    fake.signal('garbage{');
    expect(store.message().window).toBeNull(); // ignored
    expect(changes).toHaveLength(3);
  });

  it('owner lost → unavailable; regained → refreshed', async () => {
    const { fake, store, changes } = await setup();
    fake.owner(false);
    expect(store.message()).toEqual({ type: 'context', shellAvailable: false, window: null });
    fake.state.active = CODE;
    fake.owner(true);
    await tick();
    expect(store.available).toBe(true);
    expect(store.message().window?.wmClass).toBe('Code');
    expect(changes).toHaveLength(3);
  });

  it('starts fine with no extension, then picks it up', async () => {
    const { fake, store, changes } = await setup({ owner: false });
    expect(store.available).toBe(false);
    expect(changes).toHaveLength(0);
    fake.owner(true);
    await tick();
    expect(store.available).toBe(true);
  });

  it('a stale GetActiveWindow reply does not overwrite a newer signal', async () => {
    const fake = fakeTransport({ owner: false });
    let release!: (v: string) => void;
    fake.t.getActiveWindow = () => new Promise<string>((r) => (release = r));
    const store = new ContextStore();
    const client = new ShellClient({ store, log, transport: async () => fake.t });
    await client.start();
    fake.owner(true); // starts a slow refresh
    fake.signal(CODE);
    release(PTYXIS);
    await tick();
    expect(store.message().window?.wmClass).toBe('Code');
  });

  it('survives GetActiveWindow failing, bus errors and a missing bus', async () => {
    const { fake, store } = await setup();
    fake.error(new Error('bus closed'));
    expect(store.available).toBe(false);

    const store2 = new ContextStore();
    const c2 = new ShellClient({
      store: store2,
      log,
      transport: async () => {
        throw new Error('no DBUS_SESSION_BUS_ADDRESS');
      },
    });
    await expect(c2.start()).resolves.toBeUndefined();
    expect(store2.available).toBe(false);

    const f3 = fakeTransport();
    f3.t.getActiveWindow = async () => {
      throw new Error('timeout');
    };
    const store3 = new ContextStore();
    await new ShellClient({ store: store3, log, transport: async () => f3.t }).start();
    expect(store3.available).toBe(false);
  });

  it('stop() closes the transport', async () => {
    const { fake, client } = await setup();
    client.stop();
    expect(fake.t.close).toHaveBeenCalled();
  });
});
