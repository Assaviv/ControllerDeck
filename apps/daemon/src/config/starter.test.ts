import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { Config } from '@controllerdeck/protocol';
import { loadRegistry } from '../connectors/index.js';
import { starterConfig } from './starter.js';

const reg = await loadRegistry();
const root = await mkdtemp(join(tmpdir(), 'cd-starter-'));
afterAll(() => rm(root, { recursive: true, force: true }));

function checkAll(config: Config) {
  const parsed = Config.safeParse(config);
  expect(parsed.error?.issues).toBeUndefined();
  for (const profile of config.profiles)
    for (const page of profile.pages)
      for (const tile of page.tiles) {
        const a = tile.action!;
        expect([tile.id, reg.validateAction(a.connector, a.params)]).toEqual([
          tile.id,
          { ok: true },
        ]);
      }
}

describe('starter "Dev" profile', () => {
  it('is valid with a ~/Repositories folder, and uses it', async () => {
    const home = join(root, 'with');
    await mkdir(join(home, 'Repositories'), { recursive: true });
    vi.stubEnv('HOME', home);
    try {
      const c = starterConfig(home);
      checkAll(c);
      const claude = c.profiles[0]!.pages[0]!.tiles.find((t) => t.id === 's-claude')!;
      expect(claude.action!.params).toEqual({ project: '~/Repositories', args: '--continue' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('falls back to ~ when there is no ~/Repositories', async () => {
    const home = join(root, 'without');
    await mkdir(home, { recursive: true });
    vi.stubEnv('HOME', home);
    try {
      const c = starterConfig(home);
      checkAll(c);
      const code = c.profiles[0]!.pages[0]!.tiles.find((t) => t.id === 's-vscode')!;
      expect(code.action!.params).toEqual({ folder: '~' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('has two pages that link to each other', () => {
    const [main, more] = starterConfig(root).profiles[0]!.pages;
    const links = (p: typeof main) =>
      p!.tiles.filter((t) => t.action?.connector === 'flow.page').map((t) => t.action!.params);
    expect(links(main)).toEqual([{ pageId: 'dev-more' }]);
    expect(links(more)).toEqual([{ pageId: 'dev-main' }]);
  });
});

describe('flow.page', () => {
  it('needs a page or a profile, and is refused inside a sequence', () => {
    expect(reg.validateAction('flow.page', { pageId: 'p1' })).toEqual({ ok: true });
    expect(reg.validateAction('flow.page', {}).ok).toBe(false);
    const seq = reg.validateAction('flow.sequence', {
      steps: [{ connector: 'flow.page', params: { pageId: 'p1' } }],
    });
    expect(seq.ok).toBe(false);
  });
});
