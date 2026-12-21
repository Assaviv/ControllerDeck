import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CatalogEntry } from '@controllerdeck/protocol';
import { defineConnector } from './define.js';
import { ConnectorRegistry, loadRegistry } from './registry.js';
import { webOpen } from './web-open.connector.js';

const folder = defineConnector({
  id: 'test.folder',
  title: 'Folder',
  category: 'Test',
  icon: 'folder',
  description: 'Has a widget hint',
  params: z.strictObject({
    path: z.string().describe('Folder').meta({ widget: 'folder' }),
    mode: z.enum(['a', 'b']).default('a'),
  }),
  run: async () => {},
});

describe('ConnectorRegistry', () => {
  const registry = new ConnectorRegistry([webOpen, folder]);

  it('validateAction: ok for valid params', () => {
    expect(registry.validateAction('web.open', { url: 'https://a.b' })).toEqual({ ok: true });
  });

  it('validateAction: unknown connector → ok:false', () => {
    expect(registry.validateAction('system.shell', {})).toEqual({
      ok: false,
      error: 'unknown_connector',
    });
  });

  it('validateAction: bad params → ok:false with the zod issue path', () => {
    expect(registry.validateAction('web.open', { url: 'file:///etc/passwd' })).toEqual({
      ok: false,
      error: 'invalid_params: url: Only http and https URLs are allowed',
    });
    const nested = registry.validateAction('test.folder', { path: 1 });
    expect(nested.ok).toBe(false);
    expect(!nested.ok && nested.error).toMatch(/^invalid_params: path: /);
    expect(registry.validateAction('web.open', 'nope')).toMatchObject({
      error: expect.stringMatching(/^invalid_params: params: /),
    });
  });

  it('validateAction works detached (one-line ActionValidator adapter)', () => {
    const validate: (c: string, p: unknown) => { ok: boolean } = registry.validateAction;
    expect(validate('web.open', { url: 'https://a.b' })).toEqual({ ok: true });
  });

  it('catalog lists web.open with a valid, usable JSON Schema', () => {
    const entry = registry.catalog().find((e) => e.id === 'web.open');
    expect(CatalogEntry.safeParse(entry).success).toBe(true);
    expect(entry).toMatchObject({
      title: 'Open URL',
      category: 'Web',
      icon: 'globe',
      optionFields: ['browser'],
      paramsSchema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { url: { type: 'string', format: 'uri', description: 'URL' } },
        required: ['url'],
        additionalProperties: false,
      },
    });
    // It round-trips into a working validator.
    const back = z.fromJSONSchema(entry!.paramsSchema as never);
    expect(back.safeParse({ url: 'https://a.b' }).success).toBe(true);
    expect(back.safeParse({ url: 'https://a.b', shell: true }).success).toBe(false);
  });

  it('catalog carries .meta({widget}) as x-widget; defaults are not required', () => {
    const entry = registry.catalog().find((e) => e.id === 'test.folder')!;
    const props = entry.paramsSchema.properties as Record<string, Record<string, unknown>>;
    expect(props.path).toMatchObject({ type: 'string', 'x-widget': 'folder' });
    expect(props.path).not.toHaveProperty('widget');
    expect(props.mode).toMatchObject({ enum: ['a', 'b'], default: 'a' });
    expect(entry.paramsSchema.required).toEqual(['path']);
  });

  it('throws on duplicate or malformed ids', () => {
    expect(() => new ConnectorRegistry([webOpen, { ...webOpen }])).toThrow(/Duplicate/);
    expect(() => new ConnectorRegistry([{ ...webOpen, id: 'Bad Id' }])).toThrow(/Bad connector/);
  });
});

describe('loadRegistry (auto-registration)', () => {
  const dirs: string[] = [];
  afterAll(async () => {
    for (const d of dirs) await rm(d, { recursive: true, force: true });
  });

  it('finds web.open in src/connectors without a central list', async () => {
    const reg = await loadRegistry();
    expect(reg.get('web.open')).toBe(webOpen);
    // Framework and test files are not connectors.
    expect(reg.list().every((c) => !c.id.startsWith('test.'))).toBe(true);
  });

  async function fixture(files: Record<string, string>) {
    const dir = await mkdtemp(join(tmpdir(), 'cd-registry-'));
    dirs.push(dir);
    const define = pathToFileURL(join(import.meta.dirname, 'define.ts')).href;
    for (const [name, body] of Object.entries(files)) {
      await mkdir(join(dir, name, '..'), { recursive: true });
      await writeFile(
        join(dir, name),
        body.replaceAll('DEFINE', define).replaceAll('ZOD', import.meta.resolve('zod')),
      );
    }
    return dir;
  }

  const mod = (id: string) => `
    import { z } from 'ZOD';
    import { defineConnector } from 'DEFINE';
    export const c = defineConnector({ id: '${id}', title: 'T', category: 'C', icon: 'x',
      description: 'd', params: z.strictObject({}), run: async () => {} });
  `;

  it('scans subfolders, only *.connector files', async () => {
    const dir = await fixture({
      'a.connector.ts': mod('fx.a'),
      'keys/b.connector.ts': mod('fx.b'),
      'helper.ts': mod('fx.helper'),
      'a.connector.test.ts': mod('fx.test'),
    });
    const reg = await loadRegistry(dir);
    expect(
      reg
        .list()
        .map((c) => c.id)
        .sort(),
    ).toEqual(['fx.a', 'fx.b']);
  });

  it('throws at startup on duplicate ids across files', async () => {
    const dir = await fixture({ 'a.connector.ts': mod('fx.a'), 'b.connector.ts': mod('fx.a') });
    await expect(loadRegistry(dir)).rejects.toThrow(/Duplicate connector id "fx.a"/);
  });
});
