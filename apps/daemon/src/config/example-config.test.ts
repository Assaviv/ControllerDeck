// The ready-to-paste config in context/TESTING.md (a copy lives in context/examples/config.json)
// must load as-is against the real schema and the real connector registry.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Config } from '@controllerdeck/protocol';
import { loadRegistry } from '../connectors/index.js';
import { ConfigStore } from './store.js';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const examplePath = join(repo, 'context/examples/config.json');
const testingPath = join(repo, 'context/TESTING.md');

let tmp: string;
const realHome = process.env.HOME;

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'cd-example-'));
  // Folder fields must exist under $HOME: give the test a fake home with the same layout.
  process.env.HOME = join(tmp, 'home');
  await mkdir(join(tmp, 'home/Repositories/Controller/ControllerDeck'), { recursive: true });
});

afterAll(async () => {
  process.env.HOME = realHome;
  await rm(tmp, { recursive: true, force: true });
});

describe('example config', () => {
  it('TESTING.md embeds exactly context/examples/config.json', async () => {
    const md = await readFile(testingPath, 'utf8');
    const block = md.match(/<!-- example-config -->\s*```json\n([\s\S]*?)\n```/);
    expect(block, 'TESTING.md needs a ```json block after <!-- example-config -->').toBeTruthy();
    expect(JSON.parse(block![1]!)).toEqual(JSON.parse(await readFile(examplePath, 'utf8')));
  });

  it('passes the config schema and every action passes the real registry', async () => {
    const json: unknown = JSON.parse(await readFile(examplePath, 'utf8'));
    const parsed = Config.safeParse(json);
    expect(parsed.error?.issues).toBeUndefined();
    const registry = await loadRegistry();
    for (const tile of parsed.data!.profiles[0]!.pages[0]!.tiles) {
      const a = tile.action!;
      expect([tile.id, registry.validateAction(a.connector, a.params)]).toEqual([
        tile.id,
        { ok: true },
      ]);
    }
  });

  it('loads through ConfigStore unchanged (not moved aside as invalid)', async () => {
    const dir = join(tmp, 'cfg');
    await mkdir(dir);
    const text = await readFile(examplePath, 'utf8');
    await writeFile(join(dir, 'config.json'), text);
    const registry = await loadRegistry();
    const store = new ConfigStore({ dir, validateAction: registry.validateAction });
    const loaded = await store.load();
    expect(loaded.activeProfileId).toBe('test');
    expect(loaded.profiles[0]!.pages[0]!.tiles).toHaveLength(23);
  });

  it('uses most of the catalog', async () => {
    const json = JSON.parse(await readFile(examplePath, 'utf8')) as Config;
    const used = new Set(json.profiles[0]!.pages[0]!.tiles.map((t) => t.action!.connector));
    for (const id of [
      'keys.combo',
      'terminal.new',
      'claude.open',
      'dev.open-in-vscode',
      'web.search',
      'media.control',
      'audio.volume',
      'system.lock',
      'system.screenshot',
      'flow.sequence',
      'scripts.run',
      'window.focus-app',
    ]) {
      expect(used).toContain(id);
    }
  });
});
