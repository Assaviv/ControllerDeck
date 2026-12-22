import { describe, expect, it } from 'vitest';
import { Config, MAX_FOLDER_DEPTH, allTiles, folderPage, gitDirsInConfig } from './index.js';

type Raw = Record<string, unknown>;

const tile = (id: string, extra: Raw = {}): Raw => ({
  id,
  type: 'button',
  pos: { x: 0, y: 0, w: 1, h: 1 },
  props: {},
  ...extra,
});
const page = (id: string, tiles: unknown[]): Raw => ({
  id,
  name: id,
  grid: { cols: 3, rows: 3 },
  tiles,
});
const folder = (id: string, tiles: unknown[], extra: Raw = {}): Raw =>
  tile(id, { type: 'folder', props: { page: page(`${id}-page`, tiles) }, ...extra });
const config = (tiles: unknown[], extra: Raw = {}): Raw => ({
  version: 1,
  rev: 0,
  activeProfileId: 'p',
  profiles: [{ id: 'p', name: 'P', pages: [page('g', tiles)] }],
  ...extra,
});
/** `levels` folders inside each other, a button in the innermost. */
const nest = (levels: number): Raw => {
  let t = tile('leaf');
  for (let i = levels; i > 0; i--) t = folder(`f${i}`, [t]);
  return t;
};
const issues = (input: unknown) =>
  (Config.safeParse(input).error?.issues ?? []).map((i) => `${i.path.join('.')}: ${i.message}`);
const IN = 'profiles.0.pages.0.tiles.0.props.page';

describe('folders in the config schema', () => {
  it(`allows ${MAX_FOLDER_DEPTH} levels and walks every tile in them`, () => {
    const c = Config.parse(config([nest(MAX_FOLDER_DEPTH)]));
    expect([...allTiles(c)].map((t) => t.id)).toEqual(['f1', 'f2', 'f3', 'leaf']);
  });

  it('refuses one level more', () => {
    expect(issues(config([nest(MAX_FOLDER_DEPTH + 1)]))).toEqual([
      expect.stringMatching(/Folders can be nested at most 3 deep$/),
    ]);
  });

  it('refuses hostile nesting without recursing into it', () => {
    expect(issues(config([nest(50_000)]))).toEqual([
      expect.stringMatching(/Folders can be nested at most 3 deep$/),
    ]);
  });

  it.each([
    ['no page', {}],
    ['a page that is no object', { page: 'x' }],
    ['null among the tiles', { page: page('x', [null]) }],
    ['tiles that are no list', { page: { ...page('x', []), tiles: 5 } }],
    ['extra props', { page: page('x', []), extra: 1 }],
  ])('refuses %s without throwing', (_name, props) => {
    expect(issues(config([tile('f', { type: 'folder', props })])).length).toBeGreaterThan(0);
  });

  it('checks tiles in a folder like any other, pointing at the field', () => {
    expect(issues(config([folder('f', [tile('a', { pos: { x: 3, y: 0, w: 1, h: 1 } })])]))).toEqual(
      [`${IN}.tiles.0.pos: Tile a is outside the 3×3 grid`],
    );
    expect(issues(config([folder('f', [tile('a'), tile('b')])]))).toEqual([
      `${IN}.tiles.1.pos: Tile b overlaps tile a`,
    ]);
    expect(issues(config([folder('f', [tile('a', { type: 'hologram' })])]))).toEqual([
      `${IN}.tiles.0.type: Unknown tile type hologram`,
    ]);
    expect(issues(config([folder('f', [tile('a', { props: { x: 1 } })])]))).toEqual([
      expect.stringMatching(/tiles\.0\.props\.page\.tiles\.0\.props: .*x/),
    ]);
  });

  it('fills in defaults inside folders too', () => {
    const bare = { id: 'a', type: 'button', pos: { x: 0, y: 0, w: 1, h: 1 } };
    const c = Config.parse(config([folder('f', [{ ...bare, action: { connector: 'a.b' } }])]));
    const inner = folderPage(c.profiles[0]!.pages[0]!.tiles[0]!)!.tiles[0]!;
    expect(inner).toMatchObject({ props: {}, action: { params: {} } });
  });

  it('ids are unique across pages, folders and what is in them', () => {
    expect(issues(config([folder('f', [tile('g')])]))).toEqual([
      `${IN}.tiles.0.id: Duplicate id g`,
    ]);
    const at = (x: number) => ({ pos: { x, y: 0, w: 1, h: 1 } });
    const two = [folder('f', [tile('a')]), folder('h', [tile('a')], at(1))];
    expect(issues(config(two))).toEqual([expect.stringMatching(/Duplicate id a$/)]);
  });

  it('rules may only show top-level pages', () => {
    const rule = (pageId: string) =>
      issues(config([folder('f', [])], { contextRules: [{ match: { wmClass: 'code' }, pageId }] }));
    expect(rule('g')).toEqual([]);
    expect(rule('f-page')).toEqual(['contextRules.0.pageId: Unknown page f-page']);
  });

  it('git folders of status tiles inside folders are allowed', () => {
    const git = tile('s', { type: 'status', props: { source: 'git', repo: '/srv/repo' } });
    const c = Config.parse(config([folder('f1', [folder('f2', [git])])]));
    expect([...gitDirsInConfig(c)]).toEqual(['/srv/repo']);
  });
});

describe('page-link props', () => {
  const link = (props: Raw) => issues(config([tile('l', { type: 'page-link', props })]));
  it('takes a page, a profile, or nothing yet; no bad ids, no other keys', () => {
    expect(link({ pageId: 'g' })).toEqual([]);
    expect(link({ profileId: 'p' })).toEqual([]);
    expect(link({})).toEqual([]);
    expect(link({ pageId: '../x' })).toHaveLength(1);
    expect(link({ url: 'x' })).toHaveLength(1);
  });
});
