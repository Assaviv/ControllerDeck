import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { loadRegistry } from './registry.js';
import type { ConnectorContext } from './define.js';

// The deck's builder tests render forms from a snapshot of the real catalog. Keep it current:
// if this fails after changing a connector, regenerate the fixture (see the message).
const FIXTURE = new URL('../../../deck/src/builder/fixtures/catalog.json', import.meta.url);

const reg = await loadRegistry();
const ctx = { log: { warn: () => {} } } as unknown as ConnectorContext;

describe('catalog snapshot for the deck', () => {
  it('apps/deck/src/builder/fixtures/catalog.json matches the live catalog', async () => {
    const fixture = JSON.parse(await readFile(FIXTURE, 'utf8'));
    expect(
      fixture,
      'Regenerate: write JSON.stringify(registry.catalog(), null, 2) to the fixture',
    ).toEqual(reg.catalog());
  });
});

const root = await mkdtemp(join(tmpdir(), 'cd-browse-'));

describe('catalog.options with a path (folder browser)', () => {
  afterAll(() => rm(root, { recursive: true, force: true }));

  it('lists sub-folders of $HOME for a folder field', async () => {
    await mkdir(join(root, 'Projects', 'deck'), { recursive: true });
    vi.stubEnv('HOME', root);
    try {
      expect(await reg.options('terminal.new', 'cwd', ctx, '~')).toEqual({
        ok: true,
        items: [{ value: '~/Projects', label: 'Projects' }],
      });
      expect(await reg.options('claude.open', 'project', ctx, '~/Projects')).toEqual({
        ok: true,
        items: [{ value: '~/Projects/deck', label: 'deck' }],
      });
      expect(await reg.options('terminal.new', 'cwd', ctx, '/etc')).toEqual({
        ok: false,
        error: 'Folder must be inside your home folder',
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('refuses a path for fields that are not folders', async () => {
    expect(await reg.options('keys.combo', 'combo', ctx, '~')).toEqual({
      ok: false,
      error: 'not_a_folder_field',
    });
    expect(await reg.options('nope.x', 'cwd', ctx, '~')).toEqual({
      ok: false,
      error: 'unknown_connector',
    });
  });
});

describe('actions built in the deck builder', () => {
  it('the sequence the builder test produces is valid for the daemon', async () => {
    const action = JSON.parse(
      await readFile(
        new URL('../../../deck/src/builder/fixtures/sequence-action.json', import.meta.url),
        'utf8',
      ),
    );
    expect(reg.validateAction(action.connector, action.params)).toEqual({ ok: true });
  });
});
