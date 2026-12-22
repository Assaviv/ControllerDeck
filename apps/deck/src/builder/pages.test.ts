import { describe, expect, it } from 'vitest';
import { Config as ConfigSchema, allTiles, type Config, type Tile } from '@controllerdeck/protocol';
import {
  addPage,
  addProfile,
  brokenPageLinks,
  deletePage,
  deleteProfile,
  duplicatePage,
  duplicateProfile,
  movePage,
  renameProfile,
  setActiveProfile,
} from './pages';
import { replacePage } from './layout';
import { invalidTiles } from './validate';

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

  it('resets a "Go to page" fallback to a deleted page, keeps one to another page', () => {
    const toP2: Config = { ...cfg(), contextFallback: { mode: 'page', pageId: 'p2' } };
    expect(valid(deletePage(toP2, 'p2')).contextFallback).toBeUndefined();
    const toP1: Config = { ...cfg(), contextFallback: { mode: 'page', pageId: 'p1' } };
    expect(valid(deletePage(toP1, 'p2')).contextFallback).toEqual({ mode: 'page', pageId: 'p1' });
    const r = addProfile(toP2)!;
    expect(valid(deleteProfile(r.config, 'dev')).contextFallback).toBeUndefined();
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

  it('a copy has the same rules and fallback, for its own pages', () => {
    const base = cfg();
    base.profiles[0]!.contextFallback = { mode: 'page', pageId: 'p1' };
    const c = valid(duplicateProfile(base, 'dev')!.config);
    const [main, more] = c.profiles[1]!.pages;
    expect(c.profiles[1]!.contextFallback).toEqual({ mode: 'page', pageId: main!.id });
    expect(c.contextRules).toEqual([
      ...base.contextRules,
      ...base.contextRules.map((r) => ({ ...r, pageId: more!.id })),
    ]);
    // Deleting the page takes them along.
    const gone = valid(deletePage(c, main!.id));
    expect(gone.profiles[1]!.contextFallback).toBeUndefined();
  });

  it('duplicates with fresh ids and points page and profile links at the copies', () => {
    const base = cfg();
    const other = addProfile(base)!;
    // A second button on Main: opens the Dev profile itself, and one opens the other profile.
    const main = other.config.profiles[0]!.pages[0]!;
    main.tiles.push(
      {
        id: 'self',
        type: 'button',
        pos: { x: 1, y: 0, w: 1, h: 1 },
        props: {},
        action: { connector: 'flow.page', params: { profileId: 'dev' } },
      },
      {
        id: 'away',
        type: 'button',
        pos: { x: 0, y: 1, w: 1, h: 1 },
        props: {},
        action: { connector: 'flow.page', params: { profileId: other.profileId } },
      },
    );
    const r = duplicateProfile(other.config, 'dev')!;
    const c = valid(r.config);
    const copy = c.profiles[1]!;
    expect(copy.id).toBe(r.profileId);
    expect(copy.name).toBe('Dev copy');
    const [cMain, cMore] = copy.pages;
    expect(cMain!.id).not.toBe('p1');
    expect(cMain!.tiles.map((t) => t.action!.params)).toEqual([
      { pageId: cMore!.id },
      { profileId: r.profileId },
      { profileId: other.profileId },
    ]);
  });

  it('flags "Go to page" buttons whose page or profile was deleted', () => {
    const c = valid(deletePage(cfg(), 'p2'));
    expect(brokenPageLinks(c)).toEqual(
      new Map([['go', expect.stringMatching(/page that was deleted/)]]),
    );
    expect(brokenPageLinks(cfg()).size).toBe(0);
    // The editor's Save check reports it (before even looking the connector up).
    expect(invalidTiles(c, () => undefined).get('go')).toMatch(/page that was deleted/);
    const r = addProfile(cfg())!;
    const toProfile = structuredClone(r.config);
    toProfile.profiles[0]!.pages[0]!.tiles[0]!.action!.params = { profileId: r.profileId };
    const gone = valid(deleteProfile(toProfile, r.profileId));
    expect(brokenPageLinks(gone).get('go')).toMatch(/profile that was deleted/);
    // A valid page wins over a dangling profile: nothing to fix.
    toProfile.profiles[0]!.pages[0]!.tiles[0]!.action!.params = { pageId: 'p2', profileId: 'zz' };
    expect(brokenPageLinks(toProfile).size).toBe(0);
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

describe('tiles inside folders', () => {
  const at = (x: number) => ({ x, y: 0, w: 1, h: 1 });
  /** Dev's first page: a folder with a page link, a "Go to page" button and another folder. */
  const nested = (): Config => {
    const c = cfg();
    const inner = (id: string, tiles: Tile[]): Tile => ({
      id,
      type: 'folder',
      pos: at(1),
      props: { page: { id: `${id}-page`, name: 'F', grid: { cols: 3, rows: 2 }, tiles } },
    });
    c.profiles[0]!.pages[0]!.tiles.push(
      inner('f', [
        { id: 'link', type: 'page-link', pos: at(0), props: { pageId: 'p2' } },
        inner('f2', [{ id: 'home', type: 'page-link', pos: at(0), props: { profileId: 'dev' } }]),
        { ...c.profiles[0]!.pages[0]!.tiles[0]!, id: 'go2', pos: at(2) },
      ]),
    );
    return valid(c);
  };

  it('get fresh ids in copies of a page or profile (every id stays unique)', () => {
    const p = duplicatePage(nested(), 'p1')!;
    // `valid` fails on any duplicate id, folder pages included.
    expect([...allTiles(valid(p.config))]).toHaveLength(12);
    expect([...allTiles(valid(duplicateProfile(nested(), 'dev')!.config))]).toHaveLength(12);
  });

  it('links in a copied profile open the copies', () => {
    const { config, profileId } = duplicateProfile(nested(), 'dev')!;
    const copy = config.profiles.find((p) => p.id === profileId)!;
    const more = copy.pages[1]!.id;
    const tiles = [...allTiles({ profiles: [copy] })];
    const links = tiles.filter((t) => t.type === 'page-link').map((t) => t.props);
    expect(links).toEqual([{ pageId: more }, { profileId }]);
    expect(tiles.filter((t) => t.action).map((t) => t.action!.params)).toEqual([
      { pageId: more },
      { pageId: more },
    ]);
  });

  it('links to a deleted page or profile are flagged and block Save', () => {
    const c = deletePage(nested(), 'p2')!;
    expect([...brokenPageLinks(c).keys()].sort()).toEqual(['go', 'go2', 'link']);
    expect(invalidTiles(c, () => undefined).get('link')).toMatch(/page that was deleted/);
    const other = addProfile(nested())!.config;
    const gone = structuredClone(other);
    gone.profiles[1]!.pages[0]!.tiles.push(gone.profiles[0]!.pages[0]!.tiles[1]!);
    gone.profiles.shift();
    expect(brokenPageLinks(gone).get('home')).toMatch(/profile that was deleted/);
  });

  it('replacePage reaches the page inside a folder', () => {
    const next = replacePage(nested(), 'f2-page', {
      id: 'f2-page',
      name: 'F',
      grid: { cols: 5, rows: 5 },
      tiles: [],
    });
    expect([...allTiles(valid(next))].map((t) => t.id)).toEqual(['go', 'f', 'link', 'f2', 'go2']);
  });
});
