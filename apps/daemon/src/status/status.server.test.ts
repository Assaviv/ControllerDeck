import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Config, StateKey } from '@controllerdeck/protocol';
import { buildServer } from '../server.js';
import { connect, freePort, type TestClient } from '../test/helpers.js';
import type { StatusProvider } from './hub.js';

// A fake provider in place of /proc, playerctl, wpctl and git: nothing real runs.
const emits = new Map<StateKey, (v: unknown) => void>();
const provider = {
  matches: () => true,
  start: vi.fn((key: StateKey, emit: (v: unknown) => void) => void emits.set(key, emit)),
  stop: vi.fn((key: StateKey) => void emits.delete(key)),
} satisfies StatusProvider;

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(cond()).toBe(true);
};

describe('state.* over a real WebSocket', () => {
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
      statusProviders: [provider],
    });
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

  const withGitTile = (config: Config, repo: string | null, inFolder = false): Config => {
    const profile = config.profiles[0]!;
    const page = profile.pages[0]!;
    const tiles = page.tiles.filter((t) => t.id !== 'git-tile');
    const pos = { x: 0, y: page.grid.rows - 1, w: 1, h: 1 };
    if (repo) {
      const props = { source: 'git', format: 'text', repo };
      const inner = [{ id: 'nested', type: 'status', pos: { ...pos, y: 0 }, props }];
      const folder = { id: 'in-f', name: 'F', grid: { cols: 2, rows: 2 }, tiles: inner };
      tiles.push(
        inFolder
          ? { id: 'git-tile', type: 'folder', pos, props: { page: folder } }
          : { id: 'git-tile', type: 'status', pos, props },
      );
    }
    return {
      ...config,
      profiles: [{ ...profile, pages: [{ ...page, tiles }, ...profile.pages.slice(1)] }],
    };
  };

  it('closes an unauthenticated subscribe with 4401', async () => {
    const c = await connect(port);
    c.send({ type: 'state.subscribe', keys: ['sys.cpu'] });
    expect(await c.closed).toBe(4401);
    expect(provider.start).not.toHaveBeenCalled();
  });

  it('subscribe → patch, and closing the socket stops the provider', async () => {
    const c = await authed();
    c.send({ type: 'state.subscribe', keys: ['sys.cpu'] });
    await until(() => emits.has('sys.cpu'));
    emits.get('sys.cpu')!({ percent: 33 });
    expect(await c.next()).toEqual({
      type: 'state.patch',
      key: 'sys.cpu',
      value: { percent: 33 },
      at: expect.any(Number),
    });
    c.ws.close();
    await until(() => !emits.has('sys.cpu'));
  });

  it.each([
    ['on a page', false],
    ['inside a folder', true],
  ])('allows a git folder only while a status tile %s names it', async (_name, inFolder) => {
    provider.stop.mockClear();
    const c = await authed();
    c.send({ type: 'state.subscribe', keys: ['git:/srv/repo'] });
    expect(await c.next()).toMatchObject({ type: 'error', code: 'state.forbidden' });

    const r = await app.config.put(
      withGitTile(app.config.get(), '/srv/repo', inFolder),
      app.config.get().rev,
    );
    expect(r.ok).toBe(true);
    expect(await c.next()).toMatchObject({ type: 'config.updated' });
    c.send({ type: 'state.subscribe', keys: ['git:/srv/repo'] });
    await until(() => emits.has('git:/srv/repo'));

    const r2 = await app.config.put(withGitTile(app.config.get(), null), app.config.get().rev);
    expect(r2.ok).toBe(true);
    await until(() => !emits.has('git:/srv/repo'));
    expect(provider.stop).toHaveBeenCalledWith('git:/srv/repo');
    c.ws.close();
  });
});
