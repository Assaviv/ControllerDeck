import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TERMINALS, type Config } from '@controllerdeck/protocol';
import { buildServer } from '../server.js';
import { testPlatform, withParts } from '../test/platform.js';
import { connect, freePort, type TestClient } from '../test/helpers.js';

describe('management screens over the socket (03/07)', () => {
  let port: number;
  let configDir: string;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let adb: { serial: string; state: string; model?: string; reverse: boolean }[] | undefined;

  beforeAll(async () => {
    const deckDir = await mkdtemp(join(tmpdir(), 'cd-deck-'));
    await writeFile(join(deckDir, 'index.html'), '<!doctype html>');
    configDir = await mkdtemp(join(tmpdir(), 'cd-cfg-'));
    port = await freePort();
    app = await buildServer({
      port,
      deckDir,
      configDir,
      notify: async () => {},
      statusProviders: [],
      adbDevices: () => adb,
      platform: withParts(testPlatform(), {
        pointer: { ok: true, api: {} as never },
        keys: { ok: true, api: {} as never },
      }),
    });
    await app.listen({ host: '127.0.0.1', port });
  });
  afterAll(() => app.close());

  const nextOfType = async (c: TestClient, type: string) => {
    for (;;) {
      const m = await c.next();
      if (m.type === type) return m;
    }
  };

  /** A new paired device with one authenticated socket. */
  const device = async (name: string) => {
    const { deviceId, token } = await app.deck.devices.add(name);
    const c = await connect(port);
    c.send({ type: 'hello', v: 1, token });
    expect(await c.next()).toMatchObject({ type: 'hello.ok', deviceId });
    return { deviceId, token, c };
  };

  it('an unauthenticated socket cannot list devices (closed 4401)', async () => {
    const c = await connect(port);
    c.send({ type: 'devices.list' });
    expect(await c.closed).toBe(4401);
  });

  it('lists devices with connected and current, never the token hash', async () => {
    const pc = await device('PC browser');
    const { deviceId: offline } = await app.deck.devices.add('Old phone');
    pc.c.send({ type: 'devices.list' });
    const m = await nextOfType(pc.c, 'devices');
    const list = m.devices as Record<string, unknown>[];
    expect(list.find((d) => d.deviceId === pc.deviceId)).toMatchObject({
      name: 'PC browser',
      connected: true,
      current: true,
    });
    expect(list.find((d) => d.deviceId === offline)).toMatchObject({
      connected: false,
      current: false,
    });
    expect(JSON.stringify(m)).not.toContain('tokenHash');
    pc.c.ws.close();
  });

  it('revoking a phone removes its token and closes its socket; it must pair again', async () => {
    const pc = await device('PC browser');
    const phone = await device('Android phone');
    pc.c.send({ type: 'devices.revoke', deviceId: phone.deviceId });
    expect(await phone.c.closed).toBe(4401);
    const m = await nextOfType(pc.c, 'devices');
    expect((m.devices as { deviceId: string }[]).map((d) => d.deviceId)).not.toContain(
      phone.deviceId,
    );
    // The phone reconnects with its old token: refused, so the deck shows the pairing screen.
    const again = await connect(port);
    again.send({ type: 'hello', v: 1, token: phone.token });
    expect(await again.next()).toEqual({ type: 'auth.failed', reason: 'invalid_token' });
    again.ws.close();
    pc.c.ws.close();
  });

  it('a device may revoke itself: its socket closes and the token stops working', async () => {
    const pc = await device('PC browser');
    pc.c.send({ type: 'devices.revoke', deviceId: pc.deviceId });
    expect(await pc.c.closed).toBe(4401);
    expect(app.deck.devices.verify(pc.token)).toBeNull();
  });

  it('revoking an unknown device is an error', async () => {
    const pc = await device('PC browser');
    pc.c.send({ type: 'devices.revoke', deviceId: 'nope' });
    expect(await nextOfType(pc.c, 'error')).toEqual({ type: 'error', code: 'unknown_device' });
    pc.c.ws.close();
  });

  it('history: lists versions, reads one, and restoring it is a normal put with a new rev', async () => {
    const pc = await device('PC browser');
    const base = app.config.get();
    const edited = structuredClone(base);
    edited.profiles[0]!.pages[0]!.name = 'Edited';
    pc.c.send({ type: 'config.put', config: edited, expectedRev: base.rev });
    expect(await nextOfType(pc.c, 'config.ok')).toEqual({ type: 'config.ok', rev: base.rev + 1 });

    pc.c.send({ type: 'history.list' });
    const list = await nextOfType(pc.c, 'history');
    const entries = list.entries as { rev: number; savedAt: string }[];
    expect(entries[0]).toMatchObject({ rev: base.rev, savedAt: expect.any(String) });

    pc.c.send({ type: 'history.get', rev: base.rev });
    const v = await nextOfType(pc.c, 'history.version');
    const old = v.config as Config;
    expect(old.profiles[0]!.pages[0]!.name).toBe(base.profiles[0]!.pages[0]!.name);

    pc.c.send({ type: 'config.put', config: old, expectedRev: base.rev + 1 });
    expect(await nextOfType(pc.c, 'config.ok')).toEqual({ type: 'config.ok', rev: base.rev + 2 });
    expect(app.config.get().profiles[0]!.pages[0]!.name).toBe(base.profiles[0]!.pages[0]!.name);

    pc.c.send({ type: 'history.get', rev: 9999 });
    expect(await nextOfType(pc.c, 'error')).toEqual({ type: 'error', code: 'history_not_found' });
    pc.c.ws.close();
  });

  it('a broken history file is refused with the reason', async () => {
    const pc = await device('PC browser');
    await writeFile(join(configDir, 'history', '8888.json'), '{"version":1}');
    pc.c.send({ type: 'history.get', rev: 8888 });
    expect(await nextOfType(pc.c, 'error')).toMatchObject({
      type: 'error',
      code: 'history_invalid',
      message: expect.any(String),
    });
    pc.c.ws.close();
  });

  it('an imported config with bad action params is refused with the tile and reason', async () => {
    const pc = await device('PC browser');
    const before = app.config.get();
    const imported = structuredClone(before);
    imported.profiles[0]!.pages[0]!.tiles[0]!.action = {
      connector: 'web.open',
      params: { url: 'file:///etc/passwd' },
    };
    pc.c.send({ type: 'config.put', config: imported, expectedRev: before.rev });
    const m = await nextOfType(pc.c, 'config.invalid');
    expect(m.error).toMatch(new RegExp(`^tile ${imported.profiles[0]!.pages[0]!.tiles[0]!.id}: `));
    expect(app.config.get()).toEqual(before);
    pc.c.ws.close();
  });

  it('health: adb phones, ydotoold and the GNOME extension', async () => {
    const pc = await device('PC browser');
    adb = undefined;
    pc.c.send({ type: 'health.get' });
    expect(await nextOfType(pc.c, 'health')).toEqual({
      type: 'health',
      adb: null,
      ydotoold: true,
      shellExtension: false,
      platform: {
        id: 'linux',
        desktop: 'gnome',
        missing: [{ part: 'windows', reason: 'GNOME extension not active' }],
        terminals: [...TERMINALS],
        ...(app.platform.usbRules ? { usbRules: app.platform.usbRules } : {}),
      },
    });
    adb = [{ serial: 'R5C', state: 'device', model: 'Pixel_8', reverse: true }];
    app.deck.context.update(true, null);
    pc.c.send({ type: 'health.get' });
    expect(await nextOfType(pc.c, 'health')).toMatchObject({
      type: 'health',
      adb,
      ydotoold: true,
      shellExtension: true,
    });
    app.deck.context.update(false, null);
    pc.c.ws.close();
  });
});
