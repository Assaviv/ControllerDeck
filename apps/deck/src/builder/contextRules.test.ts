import { describe, expect, it } from 'vitest';
import type { Config, ContextRule } from '@controllerdeck/protocol';
import {
  addRule,
  deleteRule,
  MAX_RULES,
  moveRule,
  setFallback,
  updateRule,
  withMatch,
} from './contextRules';

const r = (pageId: string): ContextRule => ({ match: { wmClass: pageId }, pageId });
const cfg = (rules: ContextRule[]): Config => ({
  version: 1,
  rev: 1,
  activeProfileId: 'p',
  profiles: [
    { id: 'p', name: 'P', pages: [{ id: 'g', name: 'G', grid: { cols: 1, rows: 1 }, tiles: [] }] },
  ],
  contextRules: rules,
  settings: {},
});
const ids = (c: Config | null) => c?.contextRules.map((x) => x.pageId);

describe('context rule edits', () => {
  it('adds, updates, deletes and moves by index', () => {
    const c = cfg([r('a'), r('b')]);
    expect(ids(addRule(c, r('c')))).toEqual(['a', 'b', 'c']);
    expect(ids(updateRule(c, 1, r('z')))).toEqual(['a', 'z']);
    expect(ids(deleteRule(c, 0))).toEqual(['b']);
    expect(ids(moveRule(c, 0, 1))).toEqual(['b', 'a']);
    expect(ids(c)).toEqual(['a', 'b']); // untouched
  });

  it("moves a rule past other profiles' rules, which keep their place", () => {
    const c = cfg([r('g'), r('other'), r('g')]);
    c.contextRules[2] = { match: { wmClass: 'second' }, pageId: 'g' };
    const names = moveRule(c, 0, 1)!.contextRules.map((x) => x.match.wmClass);
    expect(names).toEqual(['second', 'other', 'g']);
    expect(moveRule(c, 1, 1)).toBeNull();
  });

  it('refuses out-of-range edits and a full list', () => {
    const c = cfg([r('a')]);
    expect(updateRule(c, 3, r('z'))).toBeNull();
    expect(deleteRule(c, 3)).toBeNull();
    expect(moveRule(c, 0, -1)).toBeNull();
    expect(addRule(cfg(Array.from({ length: MAX_RULES }, () => r('a'))), r('b'))).toBeNull();
  });

  it('drops an emptied match field', () => {
    const rule: ContextRule = { match: { wmClass: 'code', titleRegex: 'x' }, pageId: 'g' };
    expect(withMatch(rule, 'titleRegex', '').match).toEqual({ wmClass: 'code' });
    expect(withMatch(rule, 'wmClass', 'firefox').match).toEqual({
      wmClass: 'firefox',
      titleRegex: 'x',
    });
  });
});

describe('setFallback', () => {
  it('stores the mode, and a page only for "page"', () => {
    const c = cfg([]);
    const own = (x: Config) => x.profiles[0]!.contextFallback;
    expect(own(setFallback(c, 'p', 'stay', 'g'))).toEqual({ mode: 'stay' });
    const page = setFallback(c, 'p', 'page', 'g');
    expect(own(page)).toEqual({ mode: 'page', pageId: 'g' });
    expect(own(setFallback(page, 'p', 'page', 'x', 'h'))).toEqual({
      mode: 'page',
      pageId: 'h',
    });
    // Switching back to "page" keeps the page picked before.
    expect(own(setFallback(page, 'p', 'page', 'x'))?.pageId).toBe('g');
    expect(own(setFallback(page, 'p', 'back', 'g'))).toEqual({ mode: 'back' });
    expect(own(c)).toBeUndefined(); // untouched
  });
});
