import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Config } from '@controllerdeck/protocol';
import { validatorFromConnectors } from './actions.js';
import { ConfigStore, type StoreLog } from './store.js';

const validateAction = validatorFromConnectors({
  'web.open': { params: z.strictObject({ url: z.url({ protocol: /^https?$/ }) }) },
  'web.search': { params: z.strictObject({ engine: z.string(), query: z.string().optional() }) },
});

let dir: string;
let store: ConfigStore;

/** A small first-run config that only uses the two connectors above. */
const defaults = (): Config => ({
  version: 1,
  rev: 0,
  activeProfileId: 'default',
  profiles: [
    {
      id: 'default',
      name: 'Default',
      pages: [
        {
          id: 'main',
          name: 'Main',
          grid: { cols: 4, rows: 6 },
          tiles: [
            {
              id: 'google',
              type: 'button',
              pos: { x: 0, y: 0, w: 1, h: 1 },
              label: 'Google',
              props: {},
              action: { connector: 'web.open', params: { url: 'https://www.google.com' } },
            },
          ],
        },
      ],
    },
  ],
  contextRules: [],
  settings: {},
});

function make(extra: Partial<ConstructorParameters<typeof ConfigStore>[0]> = {}) {
  store = new ConfigStore({ dir, validateAction, watchStabilityMs: 50, defaults, ...extra });
  return store;
}

function withTiles(base: Config, tiles: unknown[]): unknown {
  const c = structuredClone(base) as Config;
  c.profiles[0]!.pages[0]!.tiles = tiles as Config['profiles'][0]['pages'][0]['tiles'];
  return c;
}

const button = (id: string, x: number, y: number, action?: unknown) => ({
  id,
  type: 'button',
  pos: { x, y, w: 1, h: 1 },
  props: {},
  ...(action ? { action } : {}),
});

async function waitFor(cond: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cd-config-'));
});

afterEach(async () => {
  await store?.close();
  await rm(dir, { recursive: true, force: true });
});

describe('load', () => {
  it('writes a default config (mode 0600) when the file is missing', async () => {
    const c = await make().load();
    expect(c.rev).toBe(0);
    expect(c.profiles[0]!.pages[0]!.grid).toEqual({ cols: 4, rows: 6 });
    expect(c.profiles[0]!.pages[0]!.tiles[0]!.action?.connector).toBe('web.open');
    const st = await stat(store.file);
    expect(st.mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(store.file, 'utf8'))).toEqual(c);
  });

  it('loads an existing file', async () => {
    const c = await make().load();
    const again = await make().load();
    expect(again).toEqual(c);
  });

  it('keeps a config from before the terminal setting, and one that has it (07/02)', async () => {
    const old = defaults();
    old.settings = { bluetooth: true };
    await writeFile(join(dir, 'config.json'), JSON.stringify(old));
    expect(await make().load()).toEqual(old);
    // The deck of before sends settings without it; the new one sets it or leaves it out.
    const put = (settings: unknown) => store.put({ ...store.get(), settings }, store.get().rev);
    expect((await put({ terminal: 'kgx' })).ok).toBe(true);
    expect((await make().load()).settings).toEqual({ terminal: 'kgx' });
    expect((await put({})).ok).toBe(true);
    for (const terminal of ['/usr/bin/kgx', 'kgx --command=x', 'sh', '', 1]) {
      expect(await put({ terminal })).toMatchObject({ ok: false, code: 'invalid' });
    }
    expect((await readdir(dir)).filter((f) => f.startsWith('config.invalid-'))).toEqual([]);
  });

  it('moves an invalid file aside and starts from the default', async () => {
    await writeFile(join(dir, 'config.json'), '{"version":1');
    const c = await make().load();
    expect(c.rev).toBe(0);
    expect((await readdir(dir)).some((f) => f.startsWith('config.invalid-'))).toBe(true);
  });
});

describe('put', () => {
  beforeEach(async () => {
    await make().load();
  });

  it('saves a valid config and bumps rev', async () => {
    const next = withTiles(store.get(), [button('a', 0, 0), button('b', 1, 0)]);
    const r = await store.put(next, 0);
    expect(r.ok).toBe(true);
    expect(store.get().rev).toBe(1);
    const disk = JSON.parse(await readFile(store.file, 'utf8')) as Config;
    expect(disk.rev).toBe(1);
    expect(disk.profiles[0]!.pages[0]!.tiles.map((t) => t.id)).toEqual(['a', 'b']);
    expect((await stat(store.file)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(join(store.historyDir, '0.json'), 'utf8')).rev).toBe(0);
  });

  it.each([
    ['overlap', [button('a', 0, 0), { ...button('b', 0, 0), pos: { x: 0, y: 0, w: 2, h: 1 } }]],
    ['out of bounds', [button('a', 4, 0)]],
    ['unknown connector', [button('a', 0, 0, { connector: 'shell.run', params: { cmd: 'x' } })]],
    ['bad params', [button('a', 0, 0, { connector: 'web.open', params: { url: 'file:///etc' } })]],
    [
      'extra param',
      [button('a', 0, 0, { connector: 'web.open', params: { url: 'https://a.b', x: 1 } })],
    ],
    // Tile props are checked against the type's schema (protocol tiles.ts, 05/01).
    ['button props that are not in its schema', [{ ...button('a', 0, 0), props: { x: 1 } }]],
    ['an unknown tile type', [{ ...button('a', 0, 0), type: 'hologram' }]],
  ])('rejects %s', async (_name, tiles) => {
    const before = await readFile(store.file, 'utf8');
    const r = await store.put(withTiles(store.get(), tiles), 0);
    expect(r).toMatchObject({ ok: false, code: 'invalid' });
    expect(store.get().rev).toBe(0);
    expect(await readFile(store.file, 'utf8')).toBe(before);
  });

  it('says which tile has bad props, and keeps settings.enabledAddons', async () => {
    const bad = await store.put(
      withTiles(store.get(), [{ ...button('a', 0, 0), props: { x: 1 } }]),
      0,
    );
    expect(bad).toMatchObject({ ok: false, error: expect.stringMatching(/tiles\.0\.props/) });
    const off = { ...store.get(), settings: { enabledAddons: [] } };
    expect(await store.put(off, 0)).toMatchObject({ ok: true });
    expect(store.get().settings).toEqual({ enabledAddons: [] });
    const unknown = { ...store.get(), settings: { enabledAddons: ['hologram'] } };
    expect(await store.put(unknown, 1)).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('returns conflict on a stale rev', async () => {
    const base = store.get();
    expect((await store.put(withTiles(base, [button('a', 0, 0)]), 0)).ok).toBe(true);
    const r = await store.put(withTiles(base, [button('b', 0, 0)]), 0);
    expect(r).toMatchObject({ ok: false, code: 'conflict' });
    if (!r.ok && r.code === 'conflict') expect(r.current.rev).toBe(1);
    expect(store.resolveTileAction('b')).toBeUndefined();
  });

  it('serializes concurrent puts: only one wins the same rev', async () => {
    const base = store.get();
    const results = await Promise.all([
      store.put(withTiles(base, [button('a', 0, 0)]), 0),
      store.put(withTiles(base, [button('b', 0, 0)]), 0),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(store.get().rev).toBe(1);
  });

  it('keeps no more than 20 history files', async () => {
    for (let i = 0; i < 25; i++) {
      const r = await store.put(withTiles(store.get(), [button(`t${i}`, 0, 0)]), store.get().rev);
      expect(r.ok).toBe(true);
    }
    const files = (await readdir(store.historyDir)).sort((a, b) => parseInt(a) - parseInt(b));
    expect(files).toHaveLength(20);
    expect(files[0]).toBe('5.json');
    expect(files.at(-1)).toBe('24.json');
  });
});

describe('history', () => {
  beforeEach(async () => {
    await make().load();
  });

  it('lists saved versions newest first, and restoring one is a put that makes a new rev', async () => {
    expect(await store.listHistory()).toEqual([]);
    expect((await store.put(withTiles(store.get(), [button('a', 0, 0)]), 0)).ok).toBe(true);
    expect((await store.put(withTiles(store.get(), [button('b', 0, 0)]), 1)).ok).toBe(true);
    const list = await store.listHistory();
    expect(list.map((e) => e.rev)).toEqual([1, 0]);
    expect(Number.isNaN(Date.parse(list[0]!.savedAt))).toBe(false);

    const v1 = await store.readHistory(1);
    expect(v1).toMatchObject({ ok: true });
    if (!v1?.ok) throw new Error('expected a version');
    expect(v1.config.profiles[0]!.pages[0]!.tiles.map((t) => t.id)).toEqual(['a']);
    const r = await store.put(v1.config, store.get().rev);
    expect(r).toMatchObject({ ok: true, config: { rev: 3 } });
    expect(store.get().profiles[0]!.pages[0]!.tiles.map((t) => t.id)).toEqual(['a']);
  });

  it('readHistory: null for a missing or bad rev, the reason for a broken file', async () => {
    expect(await store.readHistory(42)).toBeNull();
    expect(await store.readHistory(-1)).toBeNull();
    expect(await store.readHistory(1.5)).toBeNull();
    await writeFile(join(store.historyDir, '7.json'), '{"version": 1}');
    expect(await store.readHistory(7)).toMatchObject({ ok: false, error: expect.any(String) });
  });
});

describe('atomic write', () => {
  it('leaves the original file intact when the process dies before the rename', async () => {
    await make().load();
    const original = await readFile(store.file, 'utf8');
    await store.close();

    const crashing = make({
      fs: {
        rename: () => Promise.reject(new Error('simulated crash before rename')),
      },
    });
    await crashing.load();
    await expect(crashing.put(withTiles(crashing.get(), [button('a', 0, 0)]), 0)).rejects.toThrow(
      'simulated crash',
    );

    expect(await readFile(join(dir, 'config.json'), 'utf8')).toBe(original);
    expect(crashing.get().rev).toBe(0);
    // A fresh daemon still loads the old config.
    expect((await make().load()).rev).toBe(0);
  });

  it('a leftover temp file from a real crash is ignored on load', async () => {
    await make().load();
    const original = await readFile(store.file, 'utf8');
    await writeFile(join(dir, '.config.json.deadbeef.tmp'), '{"half":');
    expect((await make().load()).rev).toBe(0);
    expect(await readFile(store.file, 'utf8')).toBe(original);
  });
});

describe('resolveTileAction', () => {
  it('finds the saved action by tile id, and nothing for unknown ids', async () => {
    await make().load();
    expect(store.resolveTileAction('google')).toEqual({
      connector: 'web.open',
      params: { url: 'https://www.google.com' },
    });
    expect(store.resolveTileAction('nope')).toBeUndefined();
  });
});

describe('external edits', () => {
  it('reloads a valid hand edit and ignores an invalid one', async () => {
    const log: StoreLog = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    await make({ log }).load();
    await store.watch();
    const changes: Config[] = [];
    store.on('change', (c: Config) => changes.push(c));

    const edited = withTiles(store.get(), [
      button('x', 0, 0, { connector: 'web.open', params: { url: 'https://example.com' } }),
    ]);
    await writeFile(store.file, JSON.stringify(edited));
    await waitFor(() => changes.length === 1);
    expect(store.get().rev).toBe(1);
    expect(store.resolveTileAction('x')?.params).toEqual({ url: 'https://example.com' });

    // Invalid: overlapping tiles. The last good config stays.
    await writeFile(
      store.file,
      JSON.stringify(withTiles(store.get(), [button('a', 0, 0), button('b', 0, 0)])),
    );
    await waitFor(() => (log.warn as ReturnType<typeof vi.fn>).mock.calls.length > 0);
    // Invalid JSON as well.
    await writeFile(store.file, '{ not json');
    await waitFor(() => (log.warn as ReturnType<typeof vi.fn>).mock.calls.length > 1);
    expect(changes).toHaveLength(1);
    expect(store.resolveTileAction('x')).toBeDefined();
    expect(store.resolveTileAction('a')).toBeUndefined();

    // A put still works afterwards and overwrites the broken file.
    const r = await store.put(withTiles(store.get(), [button('y', 0, 0)]), store.get().rev);
    expect(r.ok).toBe(true);
    expect(JSON.parse(await readFile(store.file, 'utf8')).rev).toBe(2);
  });

  it("does not re-emit for the store's own writes", async () => {
    await make().load();
    await store.watch();
    const sources: string[] = [];
    store.on('change', (_c: Config, source: string) => sources.push(source));
    await store.put(withTiles(store.get(), [button('a', 0, 0)]), 0);
    await new Promise((r) => setTimeout(r, 400));
    expect(sources).toEqual(['put']);
  });
});

describe('with the real connector registry', () => {
  it('accepts the default config and rejects bad web.open params', async () => {
    const { loadRegistry } = await import('../connectors/index.js');
    const real = (await loadRegistry()).validateAction;
    expect((await make({ validateAction: real }).load()).rev).toBe(0);
    expect(real('web.open', { url: 'https://a.b' })).toEqual({ ok: true });
    expect(real('web.open', { url: 'file:///etc/passwd' }).ok).toBe(false);
    expect(real('shell.run', {}).ok).toBe(false);
  });
});

describe('tiles inside folders', () => {
  const folder = (id: string, tiles: unknown[]) => ({
    ...button(id, 0, 0),
    type: 'folder',
    props: { page: { id: `${id}-page`, name: 'F', grid: { cols: 2, rows: 2 }, tiles } },
  });
  const open = (url: string) => ({ connector: 'web.open', params: { url } });

  it('are found by id, so taps and sliders work', async () => {
    const base = await make().load();
    const slider = {
      ...button('vol', 1, 0),
      type: 'slider',
      props: { target: 'volume', orientation: 'vertical', style: 'bar' },
    };
    const tiles = [folder('f', [folder('g', [button('deep', 0, 0, open('https://a.b')), slider])])];
    expect(await store.put(withTiles(base, tiles), 0)).toMatchObject({ ok: true });
    expect(store.resolveTileAction('deep')).toEqual(open('https://a.b'));
    expect(store.findTile('vol')?.type).toBe('slider');
    expect(store.findTile('nope')).toBeUndefined();
  });

  it('have their actions checked on save', async () => {
    const base = await make().load();
    const put = (action: unknown) =>
      store.put(withTiles(base, [folder('f', [button('bad', 0, 0, action)])]), 0);
    expect(await put(open('file:///etc/passwd'))).toMatchObject({
      ok: false,
      code: 'invalid',
      error: expect.stringMatching(/^tile bad: /),
    });
    expect(await put({ connector: 'no.such', params: {} })).toMatchObject({ ok: false });
    expect(store.get().rev).toBe(0);
  });

  it('nested deeper than 3 are refused on save', async () => {
    const base = await make().load();
    const deep = (n: number): unknown => (n ? folder(`f${n}`, [deep(n - 1)]) : button('b', 0, 0));
    expect(await store.put(withTiles(base, [deep(4)]), 0)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/nested at most 3 deep/),
    });
    expect(await store.put(withTiles(base, [deep(3)]), 0)).toMatchObject({ ok: true });
  });
});
