import { describe, expect, it } from 'vitest';
import { Config, titleRegexProblem } from './index.js';

function config(tiles: unknown[], grid = { cols: 4, rows: 6 }) {
  return {
    version: 1,
    rev: 0,
    activeProfileId: 'p',
    profiles: [{ id: 'p', name: 'P', pages: [{ id: 'g', name: 'G', grid, tiles }] }],
    contextRules: [],
    settings: {},
  };
}
const tile = (id: string, x: number, y: number, w = 1, h = 1) => ({
  id,
  type: 'button',
  pos: { x, y, w, h },
  props: {},
});

describe('Config', () => {
  it('accepts a valid config', () => {
    const r = Config.safeParse(config([tile('a', 0, 0, 2, 2), tile('b', 2, 0), tile('c', 3, 5)]));
    expect(r.success).toBe(true);
  });

  it.each([
    ['past the right edge', [tile('a', 3, 0, 2, 1)]],
    ['past the bottom edge', [tile('a', 0, 5, 1, 2)]],
    ['overlap', [tile('a', 0, 0, 2, 2), tile('b', 1, 1)]],
    ['duplicate tile id', [tile('a', 0, 0), tile('a', 1, 0)]],
    ['zero width', [tile('a', 0, 0, 0, 1)]],
    ['bad connector id', [{ ...tile('a', 0, 0), action: { connector: 'rm -rf', params: {} } }]],
  ])('rejects %s', (_name, tiles) => {
    expect(Config.safeParse(config(tiles)).success).toBe(false);
  });

  it.each([
    { cols: 1, rows: 6 },
    { cols: 9, rows: 6 },
    { cols: 4, rows: 1 },
    { cols: 4, rows: 13 },
  ])('rejects grid %o', (grid) => {
    expect(Config.safeParse(config([], grid)).success).toBe(false);
  });

  it('rejects an unknown activeProfileId', () => {
    expect(Config.safeParse({ ...config([]), activeProfileId: 'x' }).success).toBe(false);
  });

  it('rejects ids shared between a page and a tile', () => {
    expect(Config.safeParse(config([tile('g', 0, 0)])).success).toBe(false);
  });

  it('rejects a context rule pointing at an unknown page', () => {
    const c = { ...config([]), contextRules: [{ match: { wmClass: 'code' }, pageId: 'nope' }] };
    expect(Config.safeParse(c).success).toBe(false);
  });

  it('checks the no-match fallback: optional, and a page mode needs an existing page', () => {
    const fb = (contextFallback: unknown) => Config.safeParse({ ...config([]), contextFallback });
    // Absent: a live config from before the field existed still loads (the deck reads `back`).
    expect(Config.safeParse(config([])).success).toBe(true);
    expect(fb({ mode: 'back' }).success).toBe(true);
    expect(fb({ mode: 'stay' }).success).toBe(true);
    expect(fb({ mode: 'page', pageId: 'g' }).success).toBe(true);
    expect(fb({ mode: 'page' }).success).toBe(false);
    expect(fb({ mode: 'page', pageId: 'nope' }).success).toBe(false);
    expect(fb({ mode: 'home' }).success).toBe(false);
    expect(fb({ mode: 'back', extra: 1 }).success).toBe(false);
  });

  it("a profile's own fallback needs one of its own pages", () => {
    const base = config([]);
    const other = { ...structuredClone(base.profiles[0]!), id: 'other' };
    other.pages[0]!.id = 'elsewhere';
    const fb = (contextFallback: unknown) =>
      Config.safeParse({
        ...base,
        profiles: [{ ...base.profiles[0]!, contextFallback }, other],
      }).success;
    expect(fb({ mode: 'stay' })).toBe(true);
    expect(fb({ mode: 'page', pageId: 'g' })).toBe(true);
    expect(fb({ mode: 'page', pageId: 'elsewhere' })).toBe(false);
    expect(fb({ mode: 'page' })).toBe(false);
  });

  it('checks a context rule title pattern compiles', () => {
    const rule = (titleRegex: string) => ({
      ...config([]),
      contextRules: [{ match: { titleRegex }, pageId: 'g' }],
    });
    expect(Config.safeParse(rule('Visual Studio Code$')).success).toBe(true);
    expect(Config.safeParse(rule('([unclosed')).success).toBe(false);
    expect(Config.safeParse(rule('x'.repeat(257))).success).toBe(false);
    expect(Config.safeParse(rule('(a+)+$')).success).toBe(false);
  });

  it('refuses catastrophic title patterns: nested repeats and back-references', () => {
    for (const bad of [
      '(a+)+$',
      '(x*)*',
      '(x+)*',
      '(.*)*',
      '(?:ab+){2,}',
      '((a)+)+',
      '(\\d+)+',
      '(a)\\1',
    ]) {
      expect(titleRegexProblem(bad), bad).toBeDefined();
    }
    for (const ok of [
      '^GitHub',
      '(a|b)+c',
      '(ab)+',
      'a+b*',
      '(x?)+',
      '[(+]+',
      '\\(a+\\)+',
      '(a{1})+',
    ]) {
      expect(titleRegexProblem(ok), ok).toBeUndefined();
    }
    expect(titleRegexProblem('(a+)+$')).toMatch(/Nested repeats/);
    expect(titleRegexProblem('(a)\\1')).toMatch(/Back-references/);
  });

  it('rejects unknown fields', () => {
    expect(Config.safeParse({ ...config([]), shell: 'x' }).success).toBe(false);
  });

  it('names a screen locker from a fixed list, and needs none (07/04)', () => {
    const locker = (v: unknown) =>
      Config.safeParse({ ...config([]), settings: { locker: v } }).success;
    expect(locker(undefined) && locker('swaylock') && locker('hyprlock')).toBe(true);
    for (const v of ['/usr/bin/swaylock', 'swaylock -f', 'sh', '']) expect(locker(v)).toBe(false);
  });
});
