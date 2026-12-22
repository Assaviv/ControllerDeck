import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Config, StateKey } from '@controllerdeck/protocol';
import { EV_KEY, type InputEvent } from '../platform/linux/events.js';
import { buildServer } from '../server.js';
import { recordingPointer, testPlatform, withParts } from '../test/platform.js';
import type { StatusProvider } from '../status/hub.js';
import { fakeHelper, type FakePhone } from '../test/bluetooth.js';
import { connect, freePort } from '../test/helpers.js';

// The whole server with a phone on a fake helper: no BlueZ, no adapter, no real input.
const emits = new Map<StateKey, (v: unknown) => void>();
const provider: StatusProvider = {
  matches: () => true,
  start: (key, emit) => void emits.set(key, emit),
  stop: (key) => void emits.delete(key),
};
const written: InputEvent[] = [];
const until = (cond: () => boolean) => expect.poll(cond).toBe(true);

describe('a phone over Bluetooth', () => {
  const helper = fakeHelper();
  const codes: string[] = [];
  let port: number;
  let app: Awaited<ReturnType<typeof buildServer>>;

  const setBluetooth = async (on: boolean) => {
    const config = app.config.get();
    const r = await app.config.put(
      { ...config, settings: { ...config.settings, bluetooth: on } },
      config.rev,
    );
    expect(r.ok).toBe(true);
  };

  beforeAll(async () => {
    const deckDir = await mkdtemp(join(tmpdir(), 'cd-deck-'));
    await writeFile(join(deckDir, 'index.html'), '<!doctype html>');
    port = await freePort();
    app = await buildServer({
      port,
      deckDir,
      configDir: await mkdtemp(join(tmpdir(), 'cd-cfg-')),
      notify: async (c) => void codes.push(c),
      statusProviders: [provider],
      platform: withParts(testPlatform(), {
        pointer: recordingPointer((e) => void written.push(...e)),
      }),
      ydotoold: async () => true,
      bluetoothPipe: helper.pipe,
    });
    await app.listen({ host: '127.0.0.1', port });
    expect(helper.starts).toHaveLength(0); // off unless switched on
    await setBluetooth(true);
    expect(helper.starts).toHaveLength(1);
    helper.state('waiting');
  });
  afterAll(() => app.close());

  const nextOfType = async (c: FakePhone, type: string) => {
    for (;;) {
      const m = await c.next();
      if (m.type === type) return m;
    }
  };
  const authed = async () => {
    const { deviceId, token } = await app.deck.devices.add('Pixel');
    const c = helper.connect();
    c.send({ type: 'hello', v: 1, token });
    expect(await c.next()).toEqual({ type: 'hello.ok', deviceId });
    expect(await c.next()).toMatchObject({ type: 'catalog' });
    expect(await c.next()).toMatchObject({ type: 'context' });
    return { c, deviceId, token };
  };

  it('pairs with the code, then says hello with the token', async () => {
    const c = helper.connect();
    c.send({ type: 'hello', v: 1 });
    expect(await c.next()).toEqual({ type: 'auth.failed', reason: 'no_token' });
    c.send({ type: 'pair.request', deviceName: 'Pixel' });
    await until(() => codes.length === 1);
    c.send({ type: 'pair.confirm', code: codes[0] });
    const { token, deviceId } = await nextOfType(c, 'pair.ok');
    c.send({ type: 'hello', v: 1, token });
    expect(await nextOfType(c, 'hello.ok')).toEqual({ type: 'hello.ok', deviceId });
    c.close();
  });

  it.each([
    [{ type: 'invoke', reqId: 'r', connector: 'web.open', params: {} }, 4401],
    [{ type: 'config.get' }, 4401],
    [{ type: 'input.text', text: 'x' }, 4401],
    ['not json', 1008],
    [{ type: 'pair.request', deviceName: 'x'.repeat(5000) }, 1009],
  ])('before hello, %o closes the link with %i', async (msg, code) => {
    const c = helper.connect();
    c.send(msg);
    expect(await c.closed).toBe(code);
  });

  it('invokes, and reads and saves a config far over 4 KiB', async () => {
    const { c } = await authed();
    c.send({ type: 'invoke', reqId: 'r1', connector: 'nope.nope', params: {} });
    expect(await c.next()).toMatchObject({ type: 'result', reqId: 'r1', ok: false });

    c.send({ type: 'config.get' });
    const config = (await nextOfType(c, 'config')).config as Config;
    const pages = Array.from({ length: 24 }, (_, p) => ({
      id: `big-${p}`,
      name: 'דף',
      grid: { cols: 8, rows: 12 },
      tiles: Array.from({ length: 96 }, (_, i) => ({
        id: `big-${p}-${i}`,
        type: 'button',
        pos: { x: i % 8, y: Math.floor(i / 8), w: 1, h: 1 },
        label: 'כפתור',
        props: {},
      })),
    }));
    const big = {
      ...config,
      profiles: [...config.profiles, { id: 'big', name: 'Big', pages }],
    };
    expect(JSON.stringify(big).length).toBeGreaterThan(200_000);
    c.send({ type: 'config.put', config: big, expectedRev: config.rev });
    // 200 KB each way: the broadcast comes back while nothing else is lost.
    const updated = (await nextOfType(c, 'config.updated')).config as Config;
    expect(updated.profiles).toEqual(app.config.get().profiles);
    expect(updated.settings.bluetooth).toBe(true);
    expect(await nextOfType(c, 'config.ok')).toMatchObject({ rev: config.rev + 1 });
    c.close();
  });

  it('gets status values, and stops the provider when the link drops', async () => {
    const { c } = await authed();
    c.send({ type: 'state.subscribe', keys: ['sys.cpu'] });
    await until(() => emits.has('sys.cpu'));
    emits.get('sys.cpu')!({ percent: 33 });
    expect(await c.next()).toEqual({
      type: 'state.patch',
      key: 'sys.cpu',
      value: { percent: 33 },
      at: expect.any(Number),
    });
    c.drop();
    await until(() => !emits.has('sys.cpu'));
  });

  it('releases a drag lock when the link drops', async () => {
    const { c } = await authed();
    c.send({ type: 'input.button', button: 'left', state: 'down' });
    await until(() => written.some((e) => e.type === EV_KEY && e.value === 1));
    c.drop();
    await until(() => written.some((e) => e.type === EV_KEY && e.value === 0));
  });

  it('tells a revoked phone so', async () => {
    const { c, deviceId, token } = await authed();
    expect(await app.deck.revokeDevice(deviceId)).toBe(true);
    expect(await c.closed).toBe(4401);
    const again = helper.connect();
    again.send({ type: 'hello', v: 1, token });
    expect(await again.next()).toEqual({ type: 'auth.failed', reason: 'invalid_token' });
    again.close();
  });

  it('health has the state; switching off closes the phone at once and keeps the cable', async () => {
    const { c } = await authed();
    const { token } = await app.deck.devices.add('PC browser');
    const pc = await connect(port);
    pc.send({ type: 'hello', v: 1, token });
    const health = async () => {
      pc.send({ type: 'health.get' });
      for (;;) {
        const m = await pc.next();
        if (m.type === 'health') return m.bluetooth;
      }
    };
    expect(await health()).toBe('connected');
    c.close();
    await expect.poll(health).toBe('waiting');
    helper.state('adapter-off');
    expect(await health()).toBe('adapter-off');
    helper.state('waiting');

    const { c: phone } = await authed();
    await setBluetooth(false);
    expect(await phone.closed).toBe(1001);
    expect(await health()).toBeUndefined();
    expect(helper.starts).toHaveLength(1);
    await setBluetooth(true);
    expect(helper.starts).toHaveLength(2);
    pc.ws.close();
  });

  it('the devices list says who is on Bluetooth, and adds nothing for the others', async () => {
    const { c, deviceId } = await authed();
    const { deviceId: pcId, token } = await app.deck.devices.add('PC browser');
    const pc = await connect(port);
    pc.send({ type: 'hello', v: 1, token });
    const device = async (id: string) => {
      pc.send({ type: 'devices.list' });
      for (;;) {
        const m = await pc.next();
        if (m.type === 'devices')
          return (m.devices as { deviceId: string }[]).find((d) => d.deviceId === id)!;
      }
    };
    expect(await device(deviceId)).toMatchObject({ connected: true, bluetooth: true });
    expect(await device(pcId)).toMatchObject({ connected: true });
    expect(await device(pcId)).not.toHaveProperty('bluetooth');
    c.close();
    await c.closed;
    await expect.poll(async () => 'bluetooth' in (await device(deviceId))).toBe(false);
    pc.ws.close();
  });

  it('wrong pairing codes count across reconnects', async () => {
    const wrong = () => String((Number(codes.at(-1)) + 1) % 1_000_000).padStart(6, '0');
    const guess = async (times: number) => {
      const before = codes.length;
      const c = helper.connect();
      c.send({ type: 'pair.request', deviceName: 'x' });
      await until(() => codes.length === before + 1);
      let last: unknown;
      for (let i = 0; i < times; i++) {
        c.send({ type: 'pair.confirm', code: wrong() });
        last = (await c.next()).code;
      }
      c.close();
      await c.closed;
      await new Promise((r) => setTimeout(r, 20));
      return last;
    };
    expect(await guess(3)).toBe('pair_wrong_code');
    expect(await guess(2)).toBe('pair_cancelled');
    const c = helper.connect();
    c.send({ type: 'pair.request', deviceName: 'x' });
    expect(await c.next()).toEqual({ type: 'error', code: 'pair_busy' });
    c.close();
    // The cable is not affected.
    const before = codes.length;
    const usb = await connect(port);
    usb.send({ type: 'pair.request', deviceName: 'Pixel' });
    await until(() => codes.length === before + 1);
    usb.ws.close();
  });
});

describe('without the setting', () => {
  it('never starts the helper', async () => {
    const pipe = vi.fn();
    const deckDir = await mkdtemp(join(tmpdir(), 'cd-deck-'));
    const configDir = await mkdtemp(join(tmpdir(), 'cd-cfg-'));
    const port = await freePort();
    const app = await buildServer({ port, deckDir, configDir, bluetoothPipe: pipe });
    await app.listen({ host: '127.0.0.1', port });
    await app.close();
    expect(pipe).not.toHaveBeenCalled();
  });
});
