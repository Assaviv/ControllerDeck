import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildServer } from '../server.js';
import { testPlatform, withParts } from '../test/platform.js';
import { connect, freePort } from '../test/helpers.js';

describe('pairing + token auth over the socket', () => {
  let port: number;
  let app: Awaited<ReturnType<typeof buildServer>>;
  const codes: string[] = [];

  beforeAll(async () => {
    const deckDir = await mkdtemp(join(tmpdir(), 'cd-deck-'));
    await writeFile(join(deckDir, 'index.html'), '<!doctype html>');
    port = await freePort();
    app = await buildServer({
      // No installed apps, so no app names either.
      platform: withParts(testPlatform(), { apps: { ok: false, reason: 'none' } }),
      port,
      deckDir,
      configDir: await mkdtemp(join(tmpdir(), 'cd-cfg-')),
      notify: async (c) => {
        codes.push(c);
      },
    });
    await app.listen({ host: '127.0.0.1', port });
  });
  afterAll(() => app.close());

  it('without a token, hello gets auth.failed and invoke closes with 4401', async () => {
    const c = await connect(port);
    c.send({ type: 'hello', v: 1 });
    expect(await c.next()).toEqual({ type: 'auth.failed', reason: 'no_token' });
    // Unauthenticated sockets get no context broadcasts.
    const leaked = vi.fn();
    c.ws.on('message', leaked);
    app.deck.context.update(true, null);
    app.deck.context.update(false, null);
    c.send({ type: 'invoke', reqId: 'r', connector: 'web.open', params: {} });
    expect(await c.closed).toBe(4401);
    expect(leaked).not.toHaveBeenCalled();
  });

  it('a wrong token is rejected', async () => {
    const c = await connect(port);
    c.send({ type: 'hello', v: 1, token: 'A'.repeat(43) });
    expect(await c.next()).toEqual({ type: 'auth.failed', reason: 'invalid_token' });
    c.ws.close();
  });

  it('a protocol version mismatch closes with 1008', async () => {
    const c = await connect(port);
    c.send({ type: 'hello', v: 99 });
    expect(await c.next()).toMatchObject({ type: 'error', code: 'version_mismatch' });
    expect(await c.closed).toBe(1008);
  });

  it('pairs with the code, then authenticates with the token; revoke closes it', async () => {
    const c = await connect(port);
    c.send({ type: 'pair.request', deviceName: 'Pixel' });
    await expect.poll(() => codes.length).toBe(1);
    c.send({ type: 'pair.confirm', code: codes[0] });
    const ok = await c.next();
    expect(ok).toMatchObject({ type: 'pair.ok' });
    const token = ok.token as string;
    c.ws.close();

    const d = await connect(port);
    d.send({ type: 'hello', v: 1, token });
    expect(await d.next()).toEqual({ type: 'hello.ok', deviceId: ok.deviceId });
    // The catalog follows hello.ok.
    const catalog = await d.next();
    expect(catalog.type).toBe('catalog');
    expect(catalog.connectors).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'web.open' })]),
    );
    // Then the current context.
    expect(await d.next()).toEqual({ type: 'context', shellAvailable: false, window: null });
    // Context changes are broadcast to authenticated sockets.
    const win = { id: '1', wmClass: 'Code', appId: 'code.desktop', title: 'x', workspace: 0 };
    app.deck.context.update(true, win);
    expect(await d.next()).toEqual({
      type: 'context',
      shellAvailable: true,
      window: { ...win, appName: null },
    });
    // Authenticated: invoke now reaches the app layer instead of closing the socket.
    d.send({ type: 'invoke', reqId: 'r1', connector: 'nope.nope', params: {} });
    expect(await d.next()).toEqual({
      type: 'result',
      reqId: 'r1',
      ok: false,
      error: 'unknown_connector',
    });
    d.send({ type: 'invoke', reqId: 'r2', tileId: 't1' });
    // Tiles resolve through the config (03/02); t1 is not a saved tile.
    expect(await d.next()).toMatchObject({ reqId: 'r2', ok: false, error: 'unknown_tile' });
    d.send({ type: 'catalog.options', reqId: 'r3', connector: 'web.open', field: 'url' });
    expect(await d.next()).toEqual({
      type: 'catalog.options.result',
      reqId: 'r3',
      items: [],
      error: 'unknown_field',
    });

    expect(await app.deck.revokeDevice(ok.deviceId as string)).toBe(true);
    expect(await d.closed).toBe(4401);

    const e = await connect(port);
    e.send({ type: 'hello', v: 1, token });
    expect(await e.next()).toEqual({ type: 'auth.failed', reason: 'invalid_token' });
    e.ws.close();
  });
});
