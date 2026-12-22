import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ServerMessage,
  type Catalog,
  type Config,
  type Tile,
  type TileAction,
} from '@controllerdeck/protocol';

// Nothing may start: every action has to stop at its missing part.
vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: '' }) }));

const { execa } = await import('execa');
const { buildServer } = await import('../server.js');
const { connect, freePort } = await import('../test/helpers.js');
const { barePlatform, testPlatform, withParts } = await import('../test/platform.js');
type TestClient = Awaited<ReturnType<typeof connect>>;
type App = Awaited<ReturnType<typeof buildServer>>;

const scratch = () => mkdtemp(join(tmpdir(), 'cd-unavail-'));

async function start(platform: ReturnType<typeof testPlatform>, configDir?: string) {
  const deckDir = await scratch();
  await writeFile(join(deckDir, 'index.html'), '<!doctype html><title>deck</title>');
  const port = await freePort();
  const dir = configDir ?? (await scratch());
  const app = await buildServer({ port, deckDir, configDir: dir, platform });
  await app.listen({ host: '127.0.0.1', port });
  const { token } = await app.deck.devices.add('Pixel');
  return { app, port, dir, token };
}

/** The next message of this type; every message must fit the deck's strict schemas. */
async function nextOf<T = Record<string, unknown>>(c: TestClient, type: string): Promise<T> {
  for (;;) {
    const m = ServerMessage.parse(await c.next());
    if (m.type === type) return m as T;
  }
}

async function login(port: number, token: string) {
  const c = await connect(port);
  c.send({ type: 'hello', v: 1, token });
  const catalog = await nextOf<Catalog>(c, 'catalog');
  await nextOf(c, 'context');
  return { c, catalog };
}

/** One valid action per connector that needs a part, and the part. */
const ACTIONS: [string, TileAction][] = [
  ['apps', { connector: 'apps.launch', params: { app: 'org.mozilla.firefox.desktop' } }],
  ['launcher', { connector: 'web.open', params: { url: 'https://example.com' } }],
  ['launcher', { connector: 'web.search', params: { engine: 'google' } }],
  ['launcher', { connector: 'files.open-folder', params: { path: '~' } }],
  ['launcher', { connector: 'dev.open-in-vscode', params: { folder: '~' } }],
  ['terminal', { connector: 'terminal.new', params: {} }],
  ['terminal', { connector: 'claude.open', params: { project: '~' } }],
  ['keys', { connector: 'keys.combo', params: { combo: 'Ctrl+T' } }],
  ['keys', { connector: 'keys.type', params: { text: 'hi' } }],
  ['keys', { connector: 'clipboard.paste', params: { text: 'hi' } }],
  ['clipboard', { connector: 'clipboard.to-phone', params: {} }],
  ['media', { connector: 'media.control', params: { action: 'next' } }],
  ['audio', { connector: 'audio.volume', params: { mode: 'up' } }],
  ['audio', { connector: 'audio.mic-mute', params: {} }],
  ['brightness', { connector: 'system.brightness', params: { mode: 'up' } }],
  ['session', { connector: 'system.lock', params: {} }],
  ['session', { connector: 'system.notify', params: { title: 'x' } }],
  ['session', { connector: 'system.screenshot', params: { mode: 'screen' } }],
  ['windows', { connector: 'window.focus-app', params: { app: 'code.desktop' } }],
  ['windows', { connector: 'window.cycle-app', params: { app: 'C:\\Apps\\Code.exe' } }],
  ['windows', { connector: 'window.action', params: { action: 'maximize' } }],
  ['windows', { connector: 'window.move-to-workspace', params: { workspace: 2 } }],
  ['windows', { connector: 'window.switch-workspace', params: { workspace: 2 } }],
];

/** Works on any PC. */
const ANYWHERE = ['flow.page', 'flow.sequence', 'scripts.run'];

/** The layout of `config` with one page that has all those actions, one of them in a folder. */
function layout(config: Config): Config {
  const button = (id: string, i: number, action?: TileAction): Tile => ({
    id,
    type: 'button',
    pos: { x: i % 6, y: Math.floor(i / 6), w: 1, h: 1 },
    label: id,
    props: {},
    action,
  });
  const tiles = ACTIONS.map(([, action], i) => button(`t${i}`, i, action));
  const steps = [{ delayMs: 5 }, ACTIONS[0]![1], ACTIONS[7]![1]];
  tiles.push(
    button('seq', 23, { connector: 'flow.sequence', params: { steps } }),
    button('seq-on', 24, { connector: 'flow.sequence', params: { steps, stopOnError: false } }),
    {
      ...button('folder', 25),
      type: 'folder',
      props: {
        page: {
          id: 'inner',
          name: 'Inner',
          grid: { cols: 3, rows: 3 },
          tiles: [button('inside', 0, ACTIONS[7]![1])],
        },
      },
    },
    {
      id: 'slider',
      type: 'slider',
      pos: { x: 2, y: 4, w: 1, h: 2 },
      props: { target: 'volume', orientation: 'vertical', style: 'bar' },
    },
  );
  const profile = config.profiles[0]!;
  const page = { ...profile.pages[0]!, id: 'all', name: 'All', grid: { cols: 6, rows: 6 }, tiles };
  return {
    ...config,
    profiles: [{ ...profile, pages: [page] }],
    contextRules: [{ match: { wmClass: 'firefox' }, pageId: 'all' }],
    contextFallback: undefined,
  };
}

describe('a PC that can do nothing', () => {
  let s: Awaited<ReturnType<typeof start>>;
  beforeAll(async () => {
    s = await start(barePlatform());
  });
  afterAll(() => s.app.close());
  beforeEach(() => void vi.mocked(execa).mockClear());

  const put = async (c: TestClient) => {
    const config = layout(s.app.config.get());
    c.send({ type: 'config.put', config, expectedRev: config.rev });
    for (;;) {
      const m = await c.next();
      if (m.type === 'config.ok') return;
      if (m.type === 'config.invalid') throw new Error(String(m.error));
    }
  };

  it('starts, serves the deck, and starts with a layout that has only what works', async () => {
    const res = await fetch(`http://127.0.0.1:${s.port}/`);
    expect([res.status, await res.text()]).toEqual([200, expect.stringContaining('deck')]);
    const used = s.app.config
      .get()
      .profiles.flatMap((p) => p.pages.flatMap((page) => page.tiles.map((t) => t.action)));
    expect(used.map((a) => a!.connector)).toEqual(['flow.page', 'flow.page']);
  });

  it('keeps every action in the catalog, with the reason', async () => {
    const { c, catalog } = await login(s.port, s.token);
    const reasons = Object.fromEntries(catalog.connectors.map((e) => [e.id, e.unavailable]));
    expect(reasons).toEqual({
      ...Object.fromEntries(ACTIONS.map(([part, a]) => [a.connector, `No ${part} here`])),
      ...Object.fromEntries(ANYWHERE.map((id) => [id, undefined])),
    });
    c.ws.close();
  });

  it('answers every action with the reason and starts nothing', async () => {
    let { c } = await login(s.port, s.token);
    for (const [i, [part, action]] of ACTIONS.entries()) {
      if (i % 10 === 9) {
        // A new connection, or the rate limit answers.
        c.ws.close();
        ({ c } = await login(s.port, s.token));
      }
      c.send({ type: 'invoke', reqId: action.connector, ...action });
      expect(await nextOf(c, 'result')).toEqual({
        type: 'result',
        reqId: action.connector,
        ok: false,
        error: `No ${part} here`,
      });
    }
    expect(execa).not.toHaveBeenCalled();
    c.ws.close();
  });

  it('saves a layout with those actions, runs none of them, and loads it again', async () => {
    const { c } = await login(s.port, s.token);
    await put(c);
    // Again, from the version in the history: that is what restore and import do.
    await put(c);
    const saved = s.app.config.get();
    c.send({ type: 'history.get', rev: saved.rev - 1 });
    expect(await nextOf(c, 'history.version')).toMatchObject({ rev: saved.rev - 1 });
    const pressed: Record<string, unknown> = {};
    for (const tileId of ['t0', 'inside', 'seq', 'seq-on']) {
      c.send({ type: 'invoke', reqId: tileId, tileId });
      pressed[tileId] = (await nextOf<{ error?: string }>(c, 'result')).error;
    }
    expect(pressed).toEqual({
      t0: 'No apps here',
      inside: 'No keys here',
      seq: 'step 2: No apps here',
      'seq-on': 'step 2: No apps here; step 3: No keys here',
    });
    expect(execa).not.toHaveBeenCalled();
    c.ws.close();

    const again = await start(barePlatform(), s.dir);
    expect(again.app.config.get()).toEqual(saved);
    expect((await readdir(s.dir)).filter((f) => f.startsWith('config.invalid'))).toEqual([]);
    await again.app.close();
  });

  it('a slider, the trackpad and the keyboard tile say why; status tiles stay empty', async () => {
    const { c } = await login(s.port, s.token);
    await put(c);
    c.send({ type: 'slider.set', tileId: 'slider', value: 0.5 });
    expect(await nextOf(c, 'slider.error')).toMatchObject({ error: 'No audio here' });
    c.send({ type: 'input.pointer', dx: 5, dy: 5 });
    expect(await nextOf(c, 'error')).toMatchObject({
      code: 'input_unavailable',
      message: 'No pointer here',
    });
    c.send({ type: 'input.text', text: 'hi' });
    expect(await nextOf(c, 'error')).toMatchObject({
      code: 'input_failed',
      message: 'No keys here',
    });
    const keys = ['media.nowPlaying', 'media.position', 'system.brightness', 'volume', 'sys.cpu'];
    c.send({ type: 'state.subscribe', keys });
    for (const key of keys.slice(0, 3)) {
      expect(await nextOf(c, 'state.patch')).toMatchObject({ key, value: null });
    }
    c.send({ type: 'health.get' });
    expect(await nextOf(c, 'health')).toMatchObject({
      platform: { id: 'linux', missing: expect.arrayContaining([expect.anything()]) },
    });
    expect(execa).not.toHaveBeenCalled();
    c.ws.close();
  });
});

describe('a part that comes and goes', () => {
  let s: { app: App; port: number; token: string };
  let on = false;
  const focusApp = vi.fn(async () => true);
  const flip = (next: boolean) => {
    on = next;
    s.app.platform.events.emit('parts');
  };
  beforeAll(async () => {
    const api = { focusApp } as never;
    s = await start(
      withParts(testPlatform(), {
        get windows() {
          return on ? { ok: true as const, api } : { ok: false as const, reason: 'Off' };
        },
      }),
    );
  });
  afterAll(() => s.app.close());

  const reasonIn = (m: Catalog) =>
    m.connectors.find((e) => e.id === 'window.focus-app')!.unavailable;
  const focus = async (c: TestClient) => {
    const params = { app: 'code.desktop' };
    c.send({ type: 'invoke', reqId: 'f', connector: 'window.focus-app', params });
    return nextOf<{ ok: boolean; error?: string }>(c, 'result');
  };

  it('sends the catalog again, and the action works at once', async () => {
    const { c, catalog } = await login(s.port, s.token);
    expect(reasonIn(catalog)).toBe('Off');
    expect(await focus(c)).toMatchObject({ ok: false, error: 'Off' });
    flip(true);
    // Without waiting for the catalog.
    expect(await focus(c)).toMatchObject({ ok: true });
    expect(reasonIn(await nextOf<Catalog>(c, 'catalog'))).toBeUndefined();
    flip(false);
    expect(reasonIn(await nextOf<Catalog>(c, 'catalog'))).toBe('Off');
    expect(await focus(c)).toMatchObject({ ok: false, error: 'Off' });
    c.ws.close();
  });

  it('one that flaps gives one catalog, and only to phones that are let in', async () => {
    const { c } = await login(s.port, s.token);
    const stranger = await connect(s.port);
    const seen: unknown[] = [];
    const strangerSaw: unknown[] = [];
    c.ws.on('message', (d) => seen.push(JSON.parse(d.toString()).type));
    stranger.ws.on('message', (d) => strangerSaw.push(d));
    for (let i = 0; i < 50; i++) flip(i % 2 === 0);
    await new Promise((r) => setTimeout(r, 1200));
    expect(seen).toEqual([]); // It ended where it started.
    for (let i = 0; i < 51; i++) flip(i % 2 === 0);
    await new Promise((r) => setTimeout(r, 1200));
    expect(seen).toEqual(['catalog']);
    expect(strangerSaw).toEqual([]);
    c.ws.close();
    stranger.ws.close();
    flip(false);
  });
});
