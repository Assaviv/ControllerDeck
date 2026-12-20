import { describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand';
import type { ClientMessage, Config, ContextRule, WindowInfo } from '@controllerdeck/protocol';
import { createConfigStore } from './config';
import { createFocusStore } from './focus';
import type { NavState } from './nav';
import {
  appKeyOf,
  badRegex,
  createAutoSwitch,
  decideSwitch,
  MANUAL_PAUSE_MS,
  matchRule,
  ruleMatches,
} from './rules';

const win = (over: Partial<WindowInfo> = {}): WindowInfo => ({
  id: '1',
  wmClass: 'Code',
  appId: 'code.desktop',
  title: 'main.ts — ControllerDeck — Visual Studio Code',
  workspace: 0,
  ...over,
});
const firefox = win({
  id: '2',
  wmClass: 'firefox',
  appId: 'org.mozilla.firefox.desktop',
  title: 'GitHub — Mozilla Firefox',
});

const page = (id: string) => ({ id, name: id, grid: { cols: 2, rows: 2 }, tiles: [] });
const config = (rules: ContextRule[]): Config => ({
  version: 1,
  rev: 1,
  activeProfileId: 'home',
  profiles: [
    { id: 'home', name: 'Home', pages: [page('h1'), page('h2')] },
    { id: 'dev', name: 'Dev', pages: [page('d1')] },
  ],
  contextRules: rules,
  settings: {},
});

describe('ruleMatches', () => {
  it('matches the app by wmClass or app id, ignoring case and .desktop', () => {
    expect(ruleMatches({ match: { wmClass: 'code' }, pageId: 'x' }, win())).toBe(true);
    expect(ruleMatches({ match: { wmClass: 'CODE ' }, pageId: 'x' }, win({ wmClass: null }))).toBe(
      true,
    );
    expect(ruleMatches({ match: { wmClass: 'org.mozilla.firefox' }, pageId: 'x' }, firefox)).toBe(
      true,
    );
    expect(ruleMatches({ match: { wmClass: 'fire' }, pageId: 'x' }, firefox)).toBe(false);
  });

  it('matches the title with a case-insensitive regex; both fields must match', () => {
    expect(ruleMatches({ match: { titleRegex: 'controllerdeck' }, pageId: 'x' }, win())).toBe(true);
    expect(ruleMatches({ match: { titleRegex: '^GitHub' }, pageId: 'x' }, win())).toBe(false);
    expect(
      ruleMatches(
        { match: { wmClass: 'firefox', titleRegex: 'controllerdeck' }, pageId: 'x' },
        win(),
      ),
    ).toBe(false);
  });

  it('never matches with an invalid pattern or no fields', () => {
    expect(badRegex('([')).toBe(true);
    expect(badRegex('ok')).toBe(false);
    expect(badRegex(undefined)).toBe(false);
    expect(ruleMatches({ match: { titleRegex: '([' }, pageId: 'x' }, win())).toBe(false);
    expect(ruleMatches({ match: {}, pageId: 'x' }, win())).toBe(false);
  });
});

describe('matchRule', () => {
  it('returns the first match (order is priority)', () => {
    const a: ContextRule = { match: { titleRegex: 'nope' }, pageId: 'a' };
    const b: ContextRule = { match: { wmClass: 'code' }, pageId: 'b' };
    const c: ContextRule = { match: { titleRegex: 'code' }, pageId: 'c' };
    expect(matchRule([a, b, c], win())).toBe(b);
    expect(matchRule([a, b, c], null)).toBeUndefined();
  });
});

describe('appKeyOf', () => {
  it('prefers wmClass, else the app id without .desktop', () => {
    expect(appKeyOf(win())).toBe('Code');
    expect(appKeyOf(win({ wmClass: null }))).toBe('code');
    expect(appKeyOf(win({ wmClass: null, appId: null }))).toBe('');
  });
});

describe('decideSwitch', () => {
  const c = config([
    { match: { wmClass: 'code' }, pageId: 'd1' },
    { match: { wmClass: 'firefox' }, pageId: 'h2' },
  ]);

  it('targets the rule page and its profile when focus moves to a matching window', () => {
    expect(decideSwitch(c, {}, firefox, win())).toEqual({ profileId: 'dev', pageId: 'd1' });
    expect(decideSwitch(c, {}, win(), firefox)).toEqual({ profileId: 'home', pageId: 'h2' });
  });

  it('ignores title changes in the same window, no-match windows and the page already shown', () => {
    expect(decideSwitch(c, {}, win(), win({ title: 'other.ts' }))).toBeNull();
    expect(decideSwitch(c, {}, win(), win({ id: '9', wmClass: 'gimp', appId: null }))).toBeNull();
    expect(decideSwitch(c, { home: 'h2' }, win(), firefox)).toBeNull();
    expect(decideSwitch(c, {}, win(), null)).toBeNull();
  });
});

describe('createAutoSwitch', () => {
  function setup(rules: ContextRule[], enabled = true) {
    const sent: ClientMessage[] = [];
    const cfg = createConfigStore({
      send: (m) => {
        sent.push(m);
        return true;
      },
    });
    cfg.getState().receive({ type: 'config', config: config(rules) });
    const focus = createFocusStore();
    const nav = createStore<NavState>()((set, get) => ({
      pageByProfile: {},
      setPage: (p, g) => set({ pageByProfile: { ...get().pageByProfile, [p]: g } }),
    }));
    let t = 1000;
    const auto = createAutoSwitch({
      focus,
      config: cfg,
      nav,
      enabled: () => enabled,
      now: () => t,
    });
    const focusOn = (w: WindowInfo | null) =>
      focus.getState().receive({ type: 'context', shellAvailable: true, window: w });
    return { sent, cfg, nav, auto, focusOn, tick: (ms: number) => (t += ms) };
  }

  it('switches the page (and the profile through a save) when focus moves', () => {
    vi.useFakeTimers(); // the focus popup timer
    const s = setup([
      { match: { wmClass: 'firefox' }, pageId: 'h2' },
      { match: { wmClass: 'code' }, pageId: 'd1' },
    ]);
    s.focusOn(win()); // first context: never a switch
    expect(s.nav.getState().pageByProfile).toEqual({});
    s.focusOn(firefox);
    expect(s.nav.getState().pageByProfile).toEqual({ home: 'h2' });
    expect(s.sent).toEqual([]);
    s.focusOn(win());
    expect(s.nav.getState().pageByProfile.dev).toBe('d1');
    expect(s.sent).toMatchObject([{ type: 'config.put', config: { activeProfileId: 'dev' } }]);
    expect(s.cfg.getState().config?.activeProfileId).toBe('dev');
    vi.useRealTimers();
  });

  it('pauses after a manual page change, and stays off when disabled or editing', () => {
    vi.useFakeTimers();
    const rules = [{ match: { wmClass: 'firefox' }, pageId: 'h2' }];
    const s = setup(rules);
    s.focusOn(win());
    s.auto.noteManual();
    s.focusOn(firefox);
    expect(s.nav.getState().pageByProfile).toEqual({});
    s.tick(MANUAL_PAUSE_MS);
    s.focusOn(win());
    s.focusOn(firefox);
    expect(s.nav.getState().pageByProfile).toEqual({ home: 'h2' });

    const off = setup(rules, false);
    off.focusOn(win());
    off.focusOn(firefox);
    expect(off.nav.getState().pageByProfile).toEqual({});

    const editing = setup(rules);
    editing.cfg.getState().edit();
    editing.focusOn(win());
    editing.focusOn(firefox);
    expect(editing.nav.getState().pageByProfile).toEqual({});
    vi.useRealTimers();
  });
});
