import { appendFile, mkdir, mkdtemp, rename, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { beforeEach, describe, expect, it } from 'vitest';
import { FIRST_READ_BYTES, openTranscript, TranscriptReader } from './claudeTranscript.js';

// Made-up lines in the shape Claude Code writes; no real conversation.

let root: string;
let projects: string;
let file: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cd-tr-'));
  projects = join(root, 'projects');
  await mkdir(join(projects, 'p'), { recursive: true });
  file = join(projects, 'p', 's.jsonl');
});

const T0 = Date.parse('2026-01-01T00:00:00.000Z');
const answer = (id: string, sec: number, input: number, extra: object = {}) =>
  JSON.stringify({
    type: 'assistant',
    isSidechain: false,
    timestamp: new Date(T0 + sec * 1000).toISOString(),
    message: {
      id,
      model: 'claude-opus-5',
      content: [{ type: 'text', text: 'made up' }],
      usage: {
        input_tokens: input,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 10,
        output_tokens: 1,
      },
    },
    ...extra,
  }) + '\n';
const BOUNDARY = '{"type":"system","subtype":"compact_boundary","isSidechain":false}\n';
const filler = (bytes: number) => `{"type":"user","message":{"content":"${'x'.repeat(bytes)}"}}\n`;
const reader = () => new TranscriptReader(file, projects);

describe('TranscriptReader', () => {
  it('context is the last answer; tokens count each answer once', async () => {
    await writeFile(file, answer('a', 1, 5) + answer('a', 1, 5) + filler(10) + answer('b', 2, 7));
    const r = reader();
    await r.read();
    expect(r.info).toEqual({
      context: { tokens: 117, at: T0 + 2000 },
      tokens: { input: 12, output: 2, cacheRead: 200, cacheWrite: 20 },
    });
  });

  it('skips subagents and error messages', async () => {
    await writeFile(
      file,
      answer('a', 1, 5) +
        answer('b', 2, 900, { isSidechain: true }) +
        answer('c', 3, 0, { isApiErrorMessage: true }) +
        answer('d', 4, 0).replace('claude-opus-5', '<synthetic>'),
    );
    const r = reader();
    await r.read();
    expect(r.info.context).toEqual({ tokens: 115, at: T0 + 1000 });
    expect(r.info.tokens?.input).toBe(5);
  });

  it('waits for the rest of a half line', async () => {
    const line = answer('b', 2, 7);
    await writeFile(file, answer('a', 1, 5) + line.slice(0, 60));
    const r = reader();
    await r.read();
    expect(r.info.context?.tokens).toBe(115);
    await appendFile(file, line.slice(60));
    await r.read();
    expect(r.info.context?.tokens).toBe(117);
    expect(r.info.tokens?.input).toBe(12);
  });

  it('an unknown format gives no fields', async () => {
    await writeFile(
      file,
      'not json "usage"\n{"type":"assistant","message":{"usage":{"tokens":5}}}\n[1,"usage"]\n' +
        '{"kind":"answer","usage":{"in":1}}\n',
    );
    const r = reader();
    await r.read();
    expect(r.info).toEqual({});
  });

  it('starts again when the file got shorter or was replaced', async () => {
    await writeFile(file, answer('a', 1, 5) + answer('b', 2, 7));
    const r = reader();
    await r.read();
    await truncate(file, answer('a', 1, 5).length);
    await r.read();
    expect(r.info.context?.tokens).toBe(115);
    expect(r.info.tokens?.input).toBe(5);
    await writeFile(`${file}.new`, answer('x', 9, 1) + filler(5000));
    await rename(`${file}.new`, file);
    await r.read();
    expect(r.info.tokens?.input).toBe(1);
  });

  it('a file that can no longer be read drops its fields', async () => {
    await writeFile(file, answer('a', 1, 5));
    const r = reader();
    await r.read();
    await rename(file, `${file}.gone`);
    await r.read();
    expect(r.info).toEqual({});
  });

  it('after a compaction the size is unknown until the next answer', async () => {
    await writeFile(file, answer('a', 1, 5) + BOUNDARY);
    const r = reader();
    await r.read();
    expect(r.info).toMatchObject({ compacted: true, tokens: { input: 5 } });
    expect(r.info.context).toBeUndefined();
    await appendFile(file, answer('b', 3, 2));
    await r.read();
    expect(r.info.context?.tokens).toBe(112);
    expect(r.info.compacted).toBeUndefined();
  });

  it("takes Claude Code's own cost total, until something is used after it", async () => {
    const cost = (extra = '') => `{"type":"cost-state","totalCostUSD":1.25${extra}}\n`;
    await writeFile(file, answer('a', 1, 5) + cost());
    const r = reader();
    await r.read();
    expect(r.info.costUsd).toBe(1.25);
    await appendFile(file, answer('b', 2, 5));
    await r.read();
    expect(r.info.costUsd).toBeUndefined();
    await appendFile(file, cost(',"hasUnknownModelCost":true'));
    await r.read();
    expect(r.info.costUsd).toBeUndefined();
  });

  it('a line of several MB is skipped, and the next one still counts', async () => {
    await writeFile(file, answer('a', 1, 5));
    const r = reader();
    await r.read();
    await appendFile(file, filler(9 * 1024 * 1024) + answer('b', 2, 7));
    await r.read();
    expect(r.info.context?.tokens).toBe(117);
    expect(r.info.tokens?.input).toBe(12);
  });

  it('50 MB: the first read takes the end only, later ones are fast', async () => {
    const block = answer('old', 1, 1000) + filler(1024 * 1024);
    for (let i = 0; i < 50; i++) await appendFile(file, block);
    await appendFile(file, answer('a', 60, 5));
    const r = reader();
    await r.read();
    // The start wasn't counted, so the total says from when it counts.
    expect(r.info.tokens).toEqual({
      input: 5,
      output: 1,
      cacheRead: 100,
      cacheWrite: 10,
      since: T0 + 60_000,
    });
    let slowest = 0;
    for (let i = 0; i < 20; i++) {
      await appendFile(file, filler(100_000) + answer(`n${i}`, 61 + i, 5));
      const t = performance.now();
      await r.read();
      slowest = Math.max(slowest, performance.now() - t);
    }
    expect(r.info.tokens?.input).toBe(105);
    expect(slowest).toBeLessThan(50);
    expect(FIRST_READ_BYTES).toBe(1024 * 1024);
  });
});

describe('openTranscript', () => {
  const ok = async (path: string) => {
    const f = await openTranscript(path, projects);
    await f?.close();
    return f !== undefined;
  };

  it('accepts only a normal .jsonl file inside the projects folder', async () => {
    await writeFile(file, '');
    expect(await ok(file)).toBe(true);
    const outside = join(root, 'secret.jsonl');
    await writeFile(outside, answer('a', 1, 5));
    expect(await ok(outside)).toBe(false);
    expect(await ok(join(projects, 'p', '..', '..', 'secret.jsonl'))).toBe(false);
    await mkdir(join(root, 'projects-other'));
    await writeFile(join(root, 'projects-other', 'x.jsonl'), '');
    expect(await ok(join(root, 'projects-other', 'x.jsonl'))).toBe(false);
    await writeFile(join(projects, 'p', 'x.txt'), '');
    expect(await ok(join(projects, 'p', 'x.txt'))).toBe(false);
    await mkdir(join(projects, 'dir.jsonl'));
    expect(await ok(join(projects, 'dir.jsonl'))).toBe(false);
    expect(await ok('p/s.jsonl')).toBe(false);
    expect(await ok(join(projects, 'p', 'missing.jsonl'))).toBe(false);
  });

  it('a link that leads outside is refused, and its content never read', async () => {
    const outside = join(root, 'secret.jsonl');
    await writeFile(outside, answer('a', 1, 5));
    await symlink(outside, file);
    expect(await ok(file)).toBe(false);
    const r = reader();
    await r.read();
    expect(r.info).toEqual({});
  });

  it('a projects folder that is itself a link works', async () => {
    await writeFile(file, answer('a', 1, 5));
    await symlink(projects, join(root, 'link'));
    const r = new TranscriptReader(join(root, 'link', 'p', 's.jsonl'), join(root, 'link'));
    await r.read();
    expect(r.info.context?.tokens).toBe(115);
  });
});
