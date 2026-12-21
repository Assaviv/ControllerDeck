import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Config } from '@controllerdeck/protocol';
import { buildServer } from '../server.js';
import { connect, freePort, type TestClient } from '../test/helpers.js';

describe('config sync over the socket', () => {
  let port: number;
  let configDir: string;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let token: string;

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
    });
    await app.listen({ host: '127.0.0.1', port });
    // Pairing itself is covered in auth/session.test.ts.
    token = (await app.deck.devices.add('Pixel')).token;
  });
  afterAll(() => app.close());

  const authed = async (): Promise<TestClient> => {
    const c = await connect(port);
    c.send({ type: 'hello', v: 1, token });
    expect(await c.next()).toMatchObject({ type: 'hello.ok' });
    // The tile types come along, so the deck offers only what this daemon accepts (05/01).
    expect(await c.next()).toMatchObject({
      type: 'catalog',
      tileTypes: expect.arrayContaining([expect.objectContaining({ type: 'button' })]),
    });
    expect(await c.next()).toMatchObject({ type: 'context' });
    return c;
  };

  const nextOfType = async (c: TestClient, type: string) => {
    for (;;) {
      const m = await c.next();
      if (m.type === type) return m;
    }
  };

  it('an unauthenticated socket cannot config.get (closed 4401)', async () => {
    const c = await connect(port);
    c.send({ type: 'config.get' });
    expect(await c.closed).toBe(4401);
  });

  it('an unauthenticated socket cannot config.put (closed 4401), and nothing is saved', async () => {
    const before = app.config.get();
    const c = await connect(port);
    c.send({ type: 'config.put', config: { ...before, profiles: [] }, expectedRev: before.rev });
    expect(await c.closed).toBe(4401);
    expect(app.config.get()).toEqual(before);
  });

  it('config.get returns the current config', async () => {
    const c = await authed();
    c.send({ type: 'config.get' });
    expect(await c.next()).toEqual({ type: 'config', config: app.config.get() });
    c.ws.close();
  });

  it('two puts with the same rev: the first is ok and broadcast, the second conflicts', async () => {
    const a = await authed();
    const b = await authed();
    const base = app.config.get();
    const edit = (label: string): Config => {
      const next = structuredClone(base);
      next.profiles[0]!.pages[0]!.tiles[0]!.label = label;
      return next;
    };

    a.send({ type: 'config.put', config: edit('From A'), expectedRev: base.rev });
    const updatedA = await nextOfType(a, 'config.updated');
    expect(await a.next()).toEqual({ type: 'config.ok', rev: base.rev + 1 });
    const updatedB = await b.next();
    expect(updatedB).toEqual(updatedA);
    expect((updatedB.config as Config).rev).toBe(base.rev + 1);

    b.send({ type: 'config.put', config: edit('From B'), expectedRev: base.rev });
    const conflict = await b.next();
    expect(conflict.type).toBe('config.conflict');
    expect((conflict.current as Config).profiles[0]!.pages[0]!.tiles[0]!.label).toBe('From A');
    a.ws.close();
    b.ws.close();
  });

  it('an invalid put gets config.invalid and changes nothing', async () => {
    const c = await authed();
    const before = app.config.get();
    const bad = structuredClone(before);
    bad.profiles[0]!.pages[0]!.tiles[0]!.action = { connector: 'system.shell', params: {} };
    c.send({ type: 'config.put', config: bad, expectedRev: before.rev });
    expect(await c.next()).toMatchObject({ type: 'config.invalid' });
    expect(app.config.get()).toEqual(before);
    c.ws.close();
  });

  it('a valid hand edit of config.json is broadcast to connected sockets', async () => {
    const c = await authed();
    const file = join(configDir, 'config.json');
    const disk = JSON.parse(await readFile(file, 'utf8')) as Config;
    disk.profiles[0]!.pages[0]!.tiles[0]!.label = 'Hand edit';
    await writeFile(file, JSON.stringify(disk, null, 2));
    const m = await nextOfType(c, 'config.updated');
    const config = m.config as Config;
    expect(config.profiles[0]!.pages[0]!.tiles[0]!.label).toBe('Hand edit');
    expect(config.rev).toBeGreaterThan(disk.rev);
    c.ws.close();
  });

  it('an invalid hand edit is not broadcast', async () => {
    const c = await authed();
    const before = app.config.get();
    await writeFile(join(configDir, 'config.json'), '{"version": 1, "broken": ');
    // A valid edit after it is the next thing the socket sees.
    await new Promise((r) => setTimeout(r, 400));
    const disk = structuredClone(before);
    disk.profiles[0]!.pages[0]!.tiles[0]!.label = 'Fixed';
    await writeFile(join(configDir, 'config.json'), JSON.stringify(disk));
    const m = await c.next();
    expect(m.type).toBe('config.updated');
    expect((m.config as Config).profiles[0]!.pages[0]!.tiles[0]!.label).toBe('Fixed');
    c.ws.close();
  });

  // No test here invokes a real tile: that would run `gio open` on the desktop.
  it('invoke with an unknown tileId → ok:false unknown_tile', async () => {
    const c = await authed();
    c.send({ type: 'invoke', reqId: 'r1', tileId: 'google-tampered' });
    expect(await c.next()).toEqual({
      type: 'result',
      reqId: 'r1',
      ok: false,
      error: 'unknown_tile',
    });
    c.ws.close();
  });

  it('invoke{tileId} cannot smuggle params (closed 1008)', async () => {
    const c = await authed();
    c.send({
      type: 'invoke',
      reqId: 'r2',
      tileId: 'google',
      params: { url: 'file:///etc/passwd' },
    });
    expect(await c.next()).toMatchObject({ type: 'error', code: 'bad_frame' });
    expect(await c.closed).toBe(1008);
  });
});
