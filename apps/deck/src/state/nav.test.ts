import { describe, expect, it } from 'vitest';
import type { Config } from '@controllerdeck/protocol';
import { createConfigStore } from './config';
import {
  activePages,
  createNavStore,
  followEditSessions,
  pageIndex,
  profileOfPage,
  shownPage,
  viewedProfile,
} from './nav';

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
const nav = (profileId: string | null, pageByProfile: Record<string, string> = {}) => ({
  profileId,
  pageByProfile,
});

describe('nav helpers', () => {
  it('shows the default profile until this device picks one', () => {
    expect(viewedProfile(config, nav(null))?.id).toBe('b');
    expect(activePages(config, nav(null)).map((p) => p.id)).toEqual(['b1', 'b2']);
    expect(pageIndex(config, nav(null, { b: 'b2' }))).toBe(1);
    // Unknown or missing: the first page.
    expect(pageIndex(config, nav(null, { b: 'gone' }))).toBe(0);
    expect(pageIndex(config, nav(null))).toBe(0);
  });

  it("uses this device's own profile, falling back when it was deleted", () => {
    expect(viewedProfile(config, nav('a'))?.id).toBe('a');
    expect(shownPage(config, nav('a', { b: 'b2' }))?.id).toBe('a1');
    expect(shownPage(config, nav('b', { b: 'b2' }))?.id).toBe('b2');
    expect(viewedProfile(config, nav('deleted'))?.id).toBe('b');
    // The default itself gone (never valid, but cached configs are not re-checked): first.
    expect(viewedProfile({ ...config, activeProfileId: 'x' }, nav('deleted'))?.id).toBe('a');
    expect(viewedProfile(null, nav('a'))).toBeUndefined();
    expect(activePages(null, nav('a'))).toEqual([]);
  });

  it('finds which profile holds a page', () => {
    expect(profileOfPage(config, 'a1')).toBe('a');
    expect(profileOfPage(config, 'zz')).toBeUndefined();
  });
});

describe('nav store', () => {
  it('switches profile and page locally', () => {
    const s = createNavStore();
    s.getState().setPage('a', 'a1');
    expect(s.getState()).toMatchObject({ profileId: 'a', pageByProfile: { a: 'a1' } });
    s.getState().setProfile('b');
    expect(s.getState()).toMatchObject({ profileId: 'b', pageByProfile: { a: 'a1' } });
  });
});

describe('followEditSessions', () => {
  function setup() {
    const cfg = createConfigStore({ send: () => true });
    cfg.getState().receive({ type: 'config', config });
    const n = createNavStore({ profileId: 'b', pageByProfile: { b: 'b2' } });
    followEditSessions(cfg, n);
    return { cfg, n };
  }

  it('Discard puts back the page and profile shown before editing', () => {
    const { cfg, n } = setup();
    cfg.getState().edit();
    // In the editor: a new page in another profile is shown, then the edit is dropped.
    n.getState().setPage('a', 'new-page');
    cfg.getState().discard();
    expect(n.getState()).toMatchObject({ profileId: 'b', pageByProfile: { b: 'b2' } });
  });

  it('a save keeps what the editor showed', () => {
    const { cfg, n } = setup();
    cfg.getState().edit();
    n.getState().setPage('a', 'a1');
    expect(cfg.getState().save()).toBe(true);
    cfg.getState().receive({ type: 'config.ok', rev: 2 });
    expect(n.getState()).toMatchObject({ profileId: 'a', pageByProfile: { a: 'a1' } });
  });
});
