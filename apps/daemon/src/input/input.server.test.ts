import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from '../server.js';
import { connect, freePort, type TestClient } from '../test/helpers.js';
import { BUTTON_CODES, EV_KEY, type InputEvent } from './events.js';

// A fake sink in place of ydotoold: no event ever reaches the session.
const written: InputEvent[] = [];
const sink = { write: (e: readonly InputEvent[]) => void written.push(...e), close: () => {} };

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(cond()).toBe(true);
};

describe('input.* over a real WebSocket', () => {
  let port: number;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let token: string;

  beforeAll(async () => {
    const deckDir = await mkdtemp(join(tmpdir(), 'cd-deck-'));
    await writeFile(join(deckDir, 'index.html'), '<!doctype html>');
    const configDir = await mkdtemp(join(tmpdir(), 'cd-cfg-'));
    port = await freePort();
    app = await buildServer({ port, deckDir, configDir, notify: async () => {}, inputSink: sink });
    await app.listen({ host: '127.0.0.1', port });
    token = (await app.deck.devices.add('Pixel')).token;
  });
  afterAll(() => app.close());

  const authed = async (): Promise<TestClient> => {
    const c = await connect(port);
    c.send({ type: 'hello', v: 1, token });
    expect(await c.next()).toMatchObject({ type: 'hello.ok' });
    expect(await c.next()).toMatchObject({ type: 'catalog' });
    expect(await c.next()).toMatchObject({ type: 'context' });
    return c;
  };

  it.each([
    { type: 'input.pointer', dx: 10, dy: 10 },
    { type: 'input.button', button: 'left', state: 'click' },
    { type: 'input.scroll', dx: 0, dy: 3 },
    { type: 'input.text', text: 'rm -rf ~' },
  ])('closes an unauthenticated %o with 4401 and sends nothing', async (msg) => {
    const c = await connect(port);
    c.send(msg);
    expect(await c.closed).toBe(4401);
    expect(written).toEqual([]);
  });

  it('closes on a malformed input frame (1008)', async () => {
    const c = await authed();
    c.send({ type: 'input.pointer', dx: 'NaN', dy: 0 });
    expect(await c.next()).toMatchObject({ type: 'error', code: 'bad_frame' });
    expect(await c.closed).toBe(1008);
  });

  it('moves, and releases a drag-locked button when the phone disconnects', async () => {
    const c = await authed();
    c.send({ type: 'input.pointer', dx: 12, dy: -4 });
    await until(() => written.length >= 3);
    expect(written.slice(0, 2).map((e) => e.value)).toEqual([12, -4]);
    written.length = 0;
    c.send({ type: 'input.button', button: 'left', state: 'down' });
    await until(() => written.some((e) => e.type === EV_KEY));
    expect(written[0]).toEqual({ type: EV_KEY, code: BUTTON_CODES.left, value: 1 });
    written.length = 0;
    c.ws.close();
    await until(() => written.some((e) => e.type === EV_KEY));
    expect(written[0]).toEqual({ type: EV_KEY, code: BUTTON_CODES.left, value: 0 });
  });
});
