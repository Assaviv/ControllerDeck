import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// No real `gio open`.
vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: '' }) }));

const { execa } = await import('execa');
const { buildServer } = await import('../server.js');
const { connect, freePort } = await import('../test/helpers.js');
type TestClient = Awaited<ReturnType<typeof connect>>;

describe('prompt-on-phone over a real WebSocket', () => {
  let port: number;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let token: string;

  beforeAll(async () => {
    const deckDir = await mkdtemp(join(tmpdir(), 'cd-deck-'));
    await writeFile(join(deckDir, 'index.html'), '<!doctype html>');
    const configDir = await mkdtemp(join(tmpdir(), 'cd-cfg-'));
    port = await freePort();
    app = await buildServer({ port, deckDir, configDir, notify: async () => {} });
    await app.listen({ host: '127.0.0.1', port });
    token = (await app.deck.devices.add('Pixel')).token;
  });
  afterAll(() => app.close());
  beforeEach(() => vi.mocked(execa).mockClear());

  const authed = async (): Promise<TestClient> => {
    const c = await connect(port);
    c.send({ type: 'hello', v: 1, token });
    expect(await c.next()).toMatchObject({ type: 'hello.ok' });
    expect(await c.next()).toMatchObject({ type: 'catalog' });
    expect(await c.next()).toMatchObject({ type: 'context' });
    return c;
  };

  const gioCalls = () =>
    vi
      .mocked(execa)
      .mock.calls.filter((c) => c[0] === 'gio')
      .map((c) => (c[1] as string[])[1]);

  it('the default config has the Search tile', () => {
    expect(app.config.resolveTileAction('s-search')).toEqual({
      connector: 'web.search',
      params: { engine: 'google' },
    });
  });

  it('round trip: Search tile → prompt → answer → gio open → ok', async () => {
    const c = await authed();
    c.send({ type: 'invoke', reqId: 'r1', tileId: 's-search' });
    const req = await c.next();
    expect(req).toMatchObject({ type: 'prompt.request', title: 'Search Google' });
    c.send({ type: 'prompt.response', promptId: req.promptId, text: 'שלום & #1' });
    expect(await c.next()).toEqual({ type: 'result', reqId: 'r1', ok: true });
    expect(gioCalls()).toEqual([
      'https://www.google.com/search?q=%D7%A9%D7%9C%D7%95%D7%9D%20%26%20%231',
    ]);
    c.ws.close();
  });

  it('cancel → ok:false, error:"cancelled", nothing opened', async () => {
    const c = await authed();
    c.send({ type: 'invoke', reqId: 'r2', connector: 'web.search', params: { engine: 'mdn' } });
    const req = await c.next();
    c.send({ type: 'prompt.response', promptId: req.promptId, text: null });
    expect(await c.next()).toEqual({ type: 'result', reqId: 'r2', ok: false, error: 'cancelled' });
    expect(gioCalls()).toEqual([]);
    c.ws.close();
  });

  it('a promptId answered from a foreign socket is ignored', async () => {
    const a = await authed();
    const b = await authed();
    a.send({ type: 'invoke', reqId: 'r3', connector: 'web.search', params: {} });
    const req = await a.next();
    b.send({ type: 'prompt.response', promptId: req.promptId, text: 'from b' });
    // b's socket stays usable and gets nothing; a's prompt is still open.
    b.send({ type: 'config.get' });
    expect(await b.next()).toMatchObject({ type: 'config' });
    expect(gioCalls()).toEqual([]);
    a.send({ type: 'prompt.response', promptId: req.promptId, text: 'from a' });
    expect(await a.next()).toEqual({ type: 'result', reqId: 'r3', ok: true });
    expect(gioCalls()).toEqual(['https://www.google.com/search?q=from%20a']);
    a.ws.close();
    b.ws.close();
  });

  it('an unknown promptId is ignored and the socket stays open', async () => {
    const c = await authed();
    c.send({ type: 'prompt.response', promptId: 'nope', text: 'x' });
    c.send({ type: 'config.get' });
    expect(await c.next()).toMatchObject({ type: 'config' });
    c.ws.close();
  });

  it('a prompt.response before auth closes the socket with 4401', async () => {
    const c = await connect(port);
    c.send({ type: 'prompt.response', promptId: 'p', text: 'x' });
    expect(await c.closed).toBe(4401);
  });

  it('closing the socket while a prompt is pending cancels it', async () => {
    const c = await authed();
    c.send({ type: 'invoke', reqId: 'r4', connector: 'web.search', params: {} });
    await c.next();
    c.ws.close();
    await c.closed;
    await vi.waitFor(() => expect(app.deck.prompts.size).toBe(0));
    expect(gioCalls()).toEqual([]);
  });

  it('a text over 2000 chars is a bad frame', async () => {
    const c = await authed();
    c.send({ type: 'prompt.response', promptId: 'p', text: 'x'.repeat(2001) });
    expect(await c.closed).toBe(1008);
  });
});
