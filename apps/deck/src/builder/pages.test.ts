import { describe, expect, it } from 'vitest';
import { Config as ConfigSchema, type Config } from '@controllerdeck/protocol';
import {
  addPage,
  addProfile,
  deletePage,
  deleteProfile,
  duplicatePage,
  duplicateProfile,
  movePage,
  renamePage,
  renameProfile,
  setActiveProfile,
} from './pages';

const cfg = (): Config => ({
  version: 1,
  rev: 3,
  activeProfileId: 'dev',
  profiles: [
    {
      id: 'dev',
      name: 'Dev',
      pages: [
        {
          id: 'p1',
          name: 'Main',
          grid: { cols: 2, rows: 2 },
          tiles: [
            {
              id: 'go',
              type: 'button',
              pos: { x: 0, y: 0, w: 1, h: 1 },
              props: {},
              action: { connector: 'flow.page', params: { pageId: 'p2' } },
            },
          ],
        },
        { id: 'p2', name: 'More', grid: { cols: 2, rows: 2 }, tiles: [] },
      ],
    },
  ],
  contextRules: [{ match: { wmClass: 'code' }, pageId: 'p2' }],
  settings: {},
});

const valid = (c: Config | null) => {
  expect(c).not.toBeNull();
  expect(ConfigSchema.safeParse(c).error?.issues).toBeUndefined();
  return c!;
};
const names = (c: Config, profile = 0) => c.profiles[profile]!.pages.map((p) => p.name);

describe('pages', () => {
  it('adds a page with a unique name', () => {
    const r = addPage(cfg(), 'dev')!;
    expect(names(valid(r.config))).toEqual(['Main', 'More', 'Page']);
    expect(r.config.profiles[0]!.pages[2]!.id).toBe(r.pageId);
  });

  it('renames, refusing empty names', () => {
    expect(names(valid(renamePage(cfg(), 'p2', ' Media ')))).toEqual(['Main', 'Media']);
    expect(renamePage(cfg(), 'p2', '  ')).toBeNull();
  });

  it('moves pages and stops at the ends', () => {
    expect(names(valid(movePage(cfg(), 'p2', -1)))).toEqual(['More', 'Main']);
    expect(movePage(cfg(), 'p1', -1)).toBeNull();
  });

  it('duplicates next to the original with fresh ids for the page and its tiles', () => {
    const r = duplicatePage(cfg(), 'p1')!;
    const c = valid(r.config);
    expect(names(c)).toEqual(['Main', 'Main copy', 'More']);
    const copy = c.profiles[0]!.pages[1]!;
    expect(copy.id).not.toBe('p1');
    expect(copy.tiles[0]!.id).not.toBe('go');
  });

  it('deletes a page and its context rules, but never the last one', () => {
    const c = valid(deletePage(cfg(), 'p2'));
    expect(names(c)).toEqual(['Main']);
    expect(c.contextRules).toEqual([]);
    expect(deletePage(c, 'p1')).toBeNull();
  });
});

describe('profiles', () => {
  it('adds a profile with one empty page', () => {
    const r = addProfile(cfg())!;
    const c = valid(r.config);
    expect(c.profiles.map((p) => p.name)).toEqual(['Dev', 'Profile']);
    expect(c.profiles[1]!.pages).toHaveLength(1);
  });

  it('renames and switches the active profile', () => {
    const r = addProfile(cfg())!;
    const c = valid(setActiveProfile(r.config, r.profileId));
    expect(c.activeProfileId).toBe(r.profileId);
    expect(valid(renameProfile(c, 'dev', 'Work')).profiles[0]!.name).toBe('Work');
    expect(setActiveProfile(c, 'nope')).toBeNull();
  });

  it('duplicates with fresh ids and points page links at the copies', () => {
    const r = duplicateProfile(cfg(), 'dev')!;
    const c = valid(r.config);
    const copy = c.profiles[1]!;
    expect(copy.name).toBe('Dev copy');
    const [main, more] = copy.pages;
    expect(main!.id).not.toBe('p1');
    expect(main!.tiles[0]!.action!.params).toEqual({ pageId: more!.id });
  });

  it('deletes a profile, activating a neighbour, but never the last one', () => {
    const r = addProfile(cfg())!;
    const c = valid(deleteProfile(r.config, 'dev'));
    expect(c.profiles).toHaveLength(1);
    expect(c.activeProfileId).toBe(r.profileId);
    expect(c.contextRules).toEqual([]);
    expect(deleteProfile(c, r.profileId)).toBeNull();
  });
});
