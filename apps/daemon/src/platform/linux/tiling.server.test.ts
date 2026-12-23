import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ServerMessage, type Catalog, type Health } from '@controllerdeck/protocol';
import { buildServer } from '../../server.js';
import { connect, freePort } from '../../test/helpers.js';
import { testPlatform, withParts } from '../../test/platform.js';
import type { Windows } from '../platform.js';

// What a phone gets from a PC with Sway that shows no notifications and has no slurp (07/04).

type TestClient = Awaited<ReturnType<typeof connect>>;

const windowAction = vi.fn(async () => true);
const run = vi.fn(async (cmd: string) => {
  if (cmd === 'busctl') throw new Error('no service');
  return { stdout: '', exitCode: 0 };
});
let app: Awaited<ReturnType<typeof buildServer>>;
let port: number;
let tty: string;

async function nextOf<T>(c: TestClient, type: string): Promise<T> {
  for (;;) {
    const m = ServerMessage.parse(await c.next());
    if (m.type === type) return m as T;
  }
}

beforeAll(async () => {
  vi.stubEnv('WAYLAND_DISPLAY', 'wayland-1');
  const dir = await mkdtemp(join(tmpdir(), 'cd-sway-'));
  tty = join(dir, 'tty');
  await writeFile(tty, '');
  await writeFile(join(dir, 'index.html'), '<!doctype html>');
  port = await freePort();
  const sway = testPlatform({
    desktop: 'sway',
    run: run as never,
    find: (n) => (n === 'slurp' ? undefined : `/usr/bin/${n}`),
    tty,
  });
  const no = 'Not available on Sway';
  const window = { id: '1', wmClass: 'foot', appId: 'foot', title: 'x', workspace: 0 };
  const api = {
    unsupported: { minimize: no, maximize: no, unmaximize: no },
    activeWindow: async () => window,
    windowAction,
  } as unknown as Windows;
  app = await buildServer({
    port,
    deckDir: dir,
    configDir: await mkdtemp(join(tmpdir(), 'cd-cfg-')),
    platform: withParts(sway, { windows: { ok: true, api } }),
  });
  await app.listen({ host: '127.0.0.1', port });
});
afterAll(async () => {
  await app.close();
  vi.unstubAllEnvs();
});

/** The code last written to the terminal. */
const code = async () => (await readFile(tty, 'utf8')).match(/\d{6}/g)!.at(-1)!;

describe('a deck on Sway', () => {
  it('pairs, and gets the right to answer Claude, with codes from the terminal', async () => {
    const c = await connect(port);
    c.send({ type: 'pair.request', deviceName: 'Pixel' });
    expect(await c.next()).toEqual({ type: 'code.shown', where: 'terminal' });
    c.send({ type: 'pair.confirm', code: await code() });
    const { token } = await nextOf<{ token: string }>(c, 'pair.ok');
    c.send({ type: 'hello', v: 1, token });
    await nextOf(c, 'hello.ok');
    await writeFile(tty, '');
    c.send({ type: 'claude.answers.request' });
    expect(await nextOf(c, 'code.shown')).toEqual({ type: 'code.shown', where: 'terminal' });
    // With the text that says what the code allows.
    expect(await readFile(tty, 'utf8')).toMatch(/Claude[\s\S]*Pixel|Pixel[\s\S]*Claude/);
    c.send({ type: 'claude.answers.confirm', code: await code() });
    const list = await nextOf<{ devices: { claudeAnswers?: boolean }[] }>(c, 'devices');
    expect(list.devices[0]!.claudeAnswers).toBe(true);
    c.ws.close();
  });

  it('is told which choices the PC cannot do, and why when one is pressed', async () => {
    const { token } = await app.deck.devices.add('Pixel');
    const c = await connect(port);
    c.send({ type: 'hello', v: 1, token });
    const { connectors } = await nextOf<Catalog>(c, 'catalog');
    const entry = (id: string) => connectors.find((e) => e.id === id)!;
    expect(entry('window.action')).not.toHaveProperty('unavailable');
    expect(entry('window.action').unavailableChoices!.action!.minimize).toBe(
      'Not available on Sway',
    );
    expect(entry('system.screenshot').unavailableChoices).toEqual({
      mode: { interactive: 'Install slurp to select an area' },
    });
    const press = async (connector: string, params: object) => {
      c.send({ type: 'invoke', reqId: 'r', connector, params });
      return nextOf<{ ok: boolean; error?: string }>(c, 'result');
    };
    expect(await press('window.action', { action: 'minimize' })).toMatchObject({
      ok: false,
      error: 'Not available on Sway',
    });
    expect(windowAction).not.toHaveBeenCalled();
    expect((await press('window.action', { action: 'close' })).ok).toBe(true);
    expect(await press('system.screenshot', { mode: 'interactive' })).toMatchObject({
      ok: false,
      error: 'Install slurp to select an area',
    });
    expect((await press('system.screenshot', { mode: 'screen' })).ok).toBe(true);
    c.send({ type: 'health.get' });
    const health = await nextOf<Health>(c, 'health');
    expect(health.platform!.lockers).toEqual(['swaylock']);
    c.ws.close();
  });
});
