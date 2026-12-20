import { describe, expect, it } from 'vitest';
import type { Config } from '@controllerdeck/protocol';
import { activePages, pageIndex, profileOfPage } from './nav';

const page = (id: string) => ({ id, name: id, grid: { cols: 2, rows: 2 }, tiles: [] });
const config: Config = {
  version: 1,
  rev: 1,
  activeProfileId: 'b',
  profiles: [
    { id: 'a', name: 'A', pages: [page('a1')] },
    { id: 'b', name: 'B', pages: [page('b1'), page('b2')] },
  ],
  contextRules: [],
  settings: {},
};

describe('nav helpers', () => {
  it('lists the active profile pages and finds the shown page', () => {
    expect(activePages(config).map((p) => p.id)).toEqual(['b1', 'b2']);
    expect(pageIndex(config, { b: 'b2' })).toBe(1);
    // Unknown or missing: the first page.
    expect(pageIndex(config, { b: 'gone' })).toBe(0);
    expect(pageIndex(config, {})).toBe(0);
  });

  it('finds which profile holds a page', () => {
    expect(profileOfPage(config, 'a1')).toBe('a');
    expect(profileOfPage(config, 'zz')).toBeUndefined();
  });
});
