import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './server.js';
import { connect, freePort } from './test/helpers.js';

let deckDir: string;
let configDir: string;
beforeAll(async () => {
  configDir = await mkdtemp(join(tmpdir(), 'cd-cfg-'));
  deckDir = await mkdtemp(join(tmpdir(), 'cd-deck-'));
  await writeFile(join(deckDir, 'index.html'), '<!doctype html><title>deck</title>');
});

describe('HTTP via inject', () => {
  it('creates config.json in the config dir on start', async () => {
    const app = await buildServer({ port: 7420, deckDir, configDir });
    const disk = JSON.parse(await readFile(join(configDir, 'config.json'), 'utf8'));
    expect(disk).toEqual(app.config.get());
    expect(app.config.resolveTileAction('s-search')?.connector).toBe('web.search');
    await app.close();
  });

  it('rejects a foreign Host with 403', async () => {
    const app = await buildServer({ port: 7420, deckDir, configDir });
    const res = await app.inject({ url: '/', headers: { host: 'evil.com' } });
    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it('serves index.html for an allowed Host, with SPA fallback', async () => {
    const app = await buildServer({ port: 7420, deckDir, configDir });
    for (const url of ['/', '/some/deep/route']) {
      const res = await app.inject({ url, headers: { host: 'localhost:7420' } });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('<title>deck</title>');
    }
    await app.close();
  });

  it('rejects a POST with a foreign Origin', async () => {
    const app = await buildServer({ port: 7420, deckDir, configDir });
    const res = await app.inject({
      method: 'POST',
      url: '/anything',
      headers: { host: '127.0.0.1:7420', origin: 'https://example.com' },
    });
    expect(res.statusCode).toBe(403);
    await app.close();
  });
});

describe('WebSocket over a real socket', () => {
  let port: number;
  let app: Awaited<ReturnType<typeof buildServer>>;
  beforeAll(async () => {
    port = await freePort();
    app = await buildServer({ port, deckDir, configDir });
    await app.listen({ host: '127.0.0.1', port });
  });
  afterAll(() => app.close());

  it('rejects an upgrade from a foreign Origin', async () => {
    await expect(connect(port, { Origin: 'https://example.com' })).rejects.toThrow('HTTP 403');
  });

  it('rejects an upgrade with a foreign Host', async () => {
    await expect(connect(port, { Host: 'evil.com' })).rejects.toThrow('HTTP 403');
  });

  it('closes with 1008 on an invalid frame', async () => {
    const c = await connect(port);
    c.send('not json');
    expect(await c.next()).toMatchObject({ type: 'error', code: 'bad_frame' });
    expect(await c.closed).toBe(1008);
  });

  it('closes with 1008 on an unknown message type', async () => {
    const c = await connect(port);
    c.send({ type: 'shell', cmd: 'id' });
    expect(await c.closed).toBe(1008);
  });

  it('closes with 4401 on invoke from an unauthenticated socket', async () => {
    const c = await connect(port);
    c.send({ type: 'invoke', reqId: 'r1', connector: 'web.open', params: {} });
    expect(await c.closed).toBe(4401);
  });
});
