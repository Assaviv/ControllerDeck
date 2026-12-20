import { describe, expect, it, vi } from 'vitest';
import type { ClientMessage, Config, ContextRule, WindowInfo } from '@controllerdeck/protocol';
import { createConfigStore } from './config';
import { createFocusStore } from './focus';
import { createNavStore } from './nav';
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
    expect(badRegex('([')).toMatch(/not a valid regular expression/);
    expect(badRegex('ok')).toBeUndefined();
    expect(badRegex(undefined)).toBeUndefined();
    expect(ruleMatches({ match: { titleRegex: '([' }, pageId: 'x' }, win())).toBe(false);
    expect(ruleMatches({ match: {}, pageId: 'x' }, win())).toBe(false);
  });
});

describe('slow patterns', () => {
  it('refuses (a+)+$ and never runs it', () => {
    expect(badRegex('(a+)+$')).toMatch(/Nested repeats/);
    const title = 'a'.repeat(1024) + '!';
    const t0 = performance.now();
    expect(ruleMatches({ match: { titleRegex: '(a+)+$' }, pageId: 'x' }, win({ title }))).toBe(
      false,
    );
    expect(performance.now() - t0).toBeLessThan(50);
  });

  it('matches a 1024-character title quickly, on its first 256 characters', () => {
    const title = 'a'.repeat(1024);
    const t0 = performance.now();
    // Quadratic-ish backtracking: fine on 256 characters, the cap keeps it that way.
    expect(ruleMatches({ match: { titleRegex: '.*.*x' }, pageId: 'x' }, win({ title }))).toBe(
      false,
    );
    expect(ruleMatches({ match: { titleRegex: '^a+$' }, pageId: 'x' }, win({ title }))).toBe(true);
    expect(
      ruleMatches({ match: { titleRegex: 'b$' }, pageId: 'x' }, win({ title: title + 'b' })),
    ).toBe(false);
    expect(performance.now() - t0).toBeLessThan(50);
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

  const none = { profileId: null, pageByProfile: {} };

  it('targets the rule page and its profile when focus moves to a matching window', () => {
    expect(decideSwitch(c, none, firefox, win())).toEqual({ profileId: 'dev', pageId: 'd1' });
    expect(decideSwitch(c, none, win(), firefox)).toEqual({ profileId: 'home', pageId: 'h2' });
  });

  it('ignores title changes in the same window, no-match windows and the page already shown', () => {
    expect(decideSwitch(c, none, win(), win({ title: 'other.ts' }))).toBeNull();
    expect(decideSwitch(c, none, win(), win({ id: '9', wmClass: 'gimp', appId: null }))).toBeNull();
    expect(
      decideSwitch(c, { profileId: null, pageByProfile: { home: 'h2' } }, win(), firefox),
    ).toBeNull();
    expect(decideSwitch(c, none, win(), null)).toBeNull();
  });

  it("compares with this device's own profile, not the config default", () => {
    // Showing Dev locally: Home's remembered page h2 is not on screen, so switch.
    const onDev = { profileId: 'dev', pageByProfile: { home: 'h2' } };
    expect(decideSwitch(c, onDev, win(), firefox)).toEqual({ profileId: 'home', pageId: 'h2' });
    expect(
      decideSwitch(c, { profileId: 'dev', pageByProfile: { dev: 'd1' } }, firefox, win()),
    ).toBeNull();
  });
});

describe('createAutoSwitch', () => {
  function setup(rules: ContextRule[], enabled = true, busy = () => false) {
    const sent: ClientMessage[] = [];
    const cfg = createConfigStore({
      send: (m) => {
        sent.push(m);
        return true;
      },
    });
    cfg.getState().receive({ type: 'config', config: config(rules) });
    const focus = createFocusStore();
    const nav = createNavStore();
    let t = 1000;
    const auto = createAutoSwitch({
      focus,
      config: cfg,
      nav,
      enabled: () => enabled,
      busy,
      now: () => t,
    });
    const focusOn = (w: WindowInfo | null) =>
      focus.getState().receive({ type: 'context', shellAvailable: true, window: w });
    return { sent, cfg, nav, auto, focusOn, tick: (ms: number) => (t += ms) };
  }

  it('switches the page and the profile locally when focus moves, never writing the config', () => {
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
    expect(s.nav.getState()).toMatchObject({ profileId: 'dev', pageByProfile: { dev: 'd1' } });
    expect(s.sent).toEqual([]);
    expect(s.cfg.getState().config?.activeProfileId).toBe('home');
    vi.useRealTimers();
  });

  it('still switches while a tile reorder is being saved (no dependency on quickSave)', () => {
    vi.useFakeTimers();
    const s = setup([{ match: { wmClass: 'code' }, pageId: 'd1' }]);
    s.focusOn(firefox);
    expect(s.cfg.getState().quickSave({ ...s.cfg.getState().config! })).toBe(true);
    s.focusOn(win());
    expect(s.nav.getState().profileId).toBe('dev');
    vi.useRealTimers();
  });

  it('waits while a finger is on the deck (swipe or tile drag)', () => {
    vi.useFakeTimers();
    let pressed = true;
    const s = setup([{ match: { wmClass: 'code' }, pageId: 'd1' }], true, () => pressed);
    s.focusOn(firefox);
    s.focusOn(win());
    expect(s.nav.getState().profileId).toBeNull();
    pressed = false;
    s.focusOn(firefox);
    s.focusOn(win());
    expect(s.nav.getState().profileId).toBe('dev');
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
