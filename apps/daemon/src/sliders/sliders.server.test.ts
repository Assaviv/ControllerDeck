import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Config } from '@controllerdeck/protocol';
import { buildServer } from '../server.js';
import { connect, freePort, type TestClient } from '../test/helpers.js';
import type { Runner } from '../exec.js';
import { testPlatform } from '../test/platform.js';

// slider.set end to end, with a mock runner (no wpctl runs) and no status providers.
const run = vi.fn(async () => ({ stdout: '', exitCode: 0 }));

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(cond()).toBe(true);
};

describe('slider.set over a real WebSocket', () => {
  let port: number;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let token: string;

  beforeAll(async () => {
    const deckDir = await mkdtemp(join(tmpdir(), 'cd-deck-'));
    await writeFile(join(deckDir, 'index.html'), '<!doctype html>');
    const configDir = await mkdtemp(join(tmpdir(), 'cd-cfg-'));
    port = await freePort();
    app = await buildServer({
      port,
      deckDir,
      configDir,
      notify: async () => {},
      statusProviders: [],
      platform: testPlatform({ run: run as unknown as Runner }),
    });
    await app.listen({ host: '127.0.0.1', port });
    token = (await app.deck.devices.add('Pixel')).token;
    // A blank page with one slider and one button.
    const cfg = app.config.get();
    const profile = cfg.profiles[0]!;
    const page = { ...profile.pages[0]!, grid: { cols: 3, rows: 3 } };
    const next: Config = {
      ...cfg,
      profiles: [
        {
          ...profile,
          pages: [
            {
              ...page,
              tiles: [
                {
                  id: 'vol',
                  type: 'slider',
                  pos: { x: 0, y: 0, w: 1, h: 2 },
                  props: { target: 'volume', orientation: 'vertical', style: 'bar' },
                },
                { id: 'btn', type: 'button', pos: { x: 1, y: 0, w: 1, h: 1 }, props: {} },
              ],
            },
          ],
        },
      ],
    };
    const r = await app.config.put(next, cfg.rev);
    expect(r.ok).toBe(true);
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

  it('closes an unauthenticated slider.set with 4401', async () => {
    const c = await connect(port);
    c.send({ type: 'slider.set', tileId: 'vol', value: 0.5 });
    expect(await c.closed).toBe(4401);
    expect(run).not.toHaveBeenCalled();
  });

  it('sets the volume from the saved tile', async () => {
    const c = await authed();
    c.send({ type: 'slider.set', tileId: 'vol', value: 0.37 });
    await until(() => run.mock.calls.length > 0);
    expect(run).toHaveBeenCalledWith(
      'wpctl',
      ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '37%'],
      undefined,
    );
    c.ws.close();
  });

  it('refuses a button tile with slider.error', async () => {
    const c = await authed();
    c.send({ type: 'slider.set', tileId: 'btn', value: 0.5 });
    expect(await c.next()).toEqual({ type: 'slider.error', tileId: 'btn', error: 'not_a_slider' });
    c.ws.close();
  });

  it('a target from the phone is a bad frame', async () => {
    const c = await authed();
    c.send({ type: 'slider.set', tileId: 'vol', value: 0.5, target: 'brightness' });
    expect(await c.next()).toMatchObject({ type: 'error', code: 'bad_frame' });
    expect(await c.closed).toBe(1008);
  });
});
