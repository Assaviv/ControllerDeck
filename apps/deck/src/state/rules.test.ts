import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, Config, ContextRule, WindowInfo } from '@controllerdeck/protocol';
import { createConfigStore } from './config';
import { createFocusStore } from './focus';
import { createNavStore } from './nav';
import {
  appKeyOf,
  badRegex,
  createAutoSwitch,
  decideSwitch,
  fallbackOf,
  MANUAL_PAUSE_MS,
  matchRule,
  ruleMatches,
  sameApp,
  SETTLE_MS,
  type ReturnPoint,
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
const config = (rules: ContextRule[], contextFallback?: Config['contextFallback']): Config => ({
  version: 1,
  rev: 1,
  activeProfileId: 'home',
  profiles: [
    { id: 'home', name: 'Home', pages: [page('h1'), page('h2'), page('h3')] },
    { id: 'dev', name: 'Dev', pages: [page('d1')] },
  ],
  contextRules: rules,
  ...(contextFallback ? { contextFallback } : {}),
  settings: {},
});
const spotify = win({ id: '3', wmClass: 'Spotify', appId: 'spotify.desktop', title: 'Spotify' });
const slack = win({ id: '4', wmClass: 'Slack', appId: 'slack.desktop', title: 'Slack' });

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
    // Generous: real backtracking on 1024 characters takes seconds; a loaded test run can take ~100 ms.
    expect(performance.now() - t0).toBeLessThan(250);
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
    // Generous: real backtracking on 1024 characters takes seconds; a loaded test run can take ~100 ms.
    expect(performance.now() - t0).toBeLessThan(250);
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

describe('sameApp', () => {
  it('compares app keys, not window ids', () => {
    expect(sameApp(win(), win({ id: '7', title: 'Open Folder' }))).toBe(true);
    expect(sameApp(win(), win({ id: '7', wmClass: 'code', appId: 'code.desktop' }))).toBe(true);
    expect(sameApp(win(), firefox)).toBe(false);
    const bare = win({ wmClass: null, appId: null });
    expect(sameApp(bare, { ...bare, id: '8' })).toBe(false);
  });
});

describe('decideSwitch', () => {
  const c = config([
    { match: { wmClass: 'code' }, pageId: 'd1' },
    { match: { wmClass: 'firefox' }, pageId: 'h2' },
  ]);

  const none = { profileId: null, pageByProfile: {} };
  const gimp = win({ id: '9', wmClass: 'gimp', appId: null, title: 'GIMP' });

  it('targets the rule page when focus moves to a matching window', () => {
    expect(decideSwitch(c, none, win(), firefox).go).toEqual({
      profileId: 'home',
      pageId: 'h2',
      by: 'rule',
    });
  });

  it('ignores title changes in the same window, no window and the page already shown', () => {
    expect(decideSwitch(c, none, win(), win({ title: 'other.ts' })).go).toBeNull();
    expect(
      decideSwitch(c, { profileId: null, pageByProfile: { home: 'h2' } }, win(), firefox).go,
    ).toBeNull();
    expect(decideSwitch(c, none, win(), null).go).toBeNull();
  });

  it("only uses the rules of this device's own profile", () => {
    // On Home, the rule for a page of Dev doesn't count, and the other way round.
    expect(decideSwitch(c, none, firefox, win()).go).toBeNull();
    expect(decideSwitch(c, { profileId: 'dev', pageByProfile: {} }, win(), firefox).go).toBeNull();
    // Another profile's rule for the same app comes first in the list: it is skipped.
    const both = config([
      { match: { wmClass: 'code' }, pageId: 'd1' },
      { match: { wmClass: 'code' }, pageId: 'h3' },
    ]);
    expect(decideSwitch(both, none, firefox, win()).go).toMatchObject({ pageId: 'h3' });
  });

  it('defaults to "back" when the config has no fallback', () => {
    expect(fallbackOf(c, 'home')).toEqual({ mode: 'back' });
    expect(fallbackOf(config([], { mode: 'stay' }), 'home')).toEqual({ mode: 'stay' });
  });

  it("uses the profile's own fallback, else a shared one that stays in the profile", () => {
    const shared = config([], { mode: 'page', pageId: 'h3' });
    expect(fallbackOf(shared, 'home')).toEqual({ mode: 'page', pageId: 'h3' });
    expect(fallbackOf(shared, 'dev')).toEqual({ mode: 'back' });
    shared.profiles[0]!.contextFallback = { mode: 'stay' };
    expect(fallbackOf(shared, 'home')).toEqual({ mode: 'stay' });
  });

  it('remembers where a rule switch started from', () => {
    const onH3 = { profileId: 'home', pageByProfile: { home: 'h3' } };
    expect(decideSwitch(c, onH3, gimp, firefox)).toEqual({
      go: { profileId: 'home', pageId: 'h2', by: 'rule' },
      back: {
        origin: { profileId: 'home', pageId: 'h3' },
        at: { profileId: 'home', pageId: 'h2' },
      },
    });
  });

  describe('fallback "back"', () => {
    const rules = config([
      { match: { wmClass: 'spotify' }, pageId: 'h2' }, // Media
      { match: { wmClass: 'slack' }, pageId: 'h3' }, // Chat
    ]);
    const at = (profileId: string, pageId: string) => ({
      profileId,
      pageByProfile: { [profileId]: pageId },
    });

    it('returns to the page from before the rule switched it', () => {
      const a = decideSwitch(rules, at('home', 'h1'), win(), spotify);
      expect(a.go).toMatchObject({ pageId: 'h2' });
      const b = decideSwitch(rules, at('home', 'h2'), spotify, win(), a.back);
      expect(b).toEqual({ go: { profileId: 'home', pageId: 'h1', by: 'fallback' }, back: null });
    });

    it('chained rules go back to the page before the first automatic switch', () => {
      // Essentials (h1) → Spotify (Media h2) → Slack (Chat h3) → VS Code: back to h1.
      const a = decideSwitch(rules, at('home', 'h1'), win(), spotify);
      const b = decideSwitch(rules, at('home', 'h2'), spotify, slack, a.back);
      expect(b.go).toMatchObject({ pageId: 'h3' });
      expect(b.back?.origin).toEqual({ profileId: 'home', pageId: 'h1' });
      expect(decideSwitch(rules, at('home', 'h3'), slack, win(), b.back).go).toEqual({
        profileId: 'home',
        pageId: 'h1',
        by: 'fallback',
      });
    });

    it('does nothing (and forgets) when the user moved since the switch', () => {
      const back: ReturnPoint = {
        origin: { profileId: 'home', pageId: 'h1' },
        at: { profileId: 'home', pageId: 'h2' },
      };
      expect(decideSwitch(rules, at('home', 'h3'), spotify, win(), back)).toEqual({
        go: null,
        back: null,
      });
      // A rule switch from there starts a fresh chain from where the user is.
      expect(decideSwitch(rules, at('home', 'h3'), win(), spotify, back).back?.origin).toEqual({
        profileId: 'home',
        pageId: 'h3',
      });
    });

    it('does nothing without a return point, or when the origin page is gone', () => {
      expect(decideSwitch(rules, at('home', 'h2'), spotify, win()).go).toBeNull();
      const back: ReturnPoint = {
        origin: { profileId: 'home', pageId: 'deleted' },
        at: { profileId: 'home', pageId: 'h2' },
      };
      expect(decideSwitch(rules, at('home', 'h2'), spotify, win(), back).go).toBeNull();
    });

    it('a dialog of the same app is not a focus change for the fallback', () => {
      const back: ReturnPoint = {
        origin: { profileId: 'home', pageId: 'h1' },
        at: { profileId: 'home', pageId: 'h2' },
      };
      const dialog = { ...spotify, id: '33', title: 'Preferences' };
      // A new window id: focusMoved says yes, but it is still Spotify.
      const r = decideSwitch(
        config([{ match: { titleRegex: '^Spotify$' }, pageId: 'h2' }]),
        at('home', 'h2'),
        spotify,
        dialog,
        back,
      );
      expect(r).toEqual({ go: null, back });
    });
  });

  it('fallback "page" shows that page, but not from another profile; rules still win', () => {
    const p = config([{ match: { wmClass: 'firefox' }, pageId: 'h2' }], {
      mode: 'page',
      pageId: 'h3',
    });
    expect(decideSwitch(p, none, firefox, win()).go).toEqual({
      profileId: 'home',
      pageId: 'h3',
      by: 'fallback',
    });
    expect(decideSwitch(p, none, win(), firefox).go).toMatchObject({ pageId: 'h2', by: 'rule' });
    expect(decideSwitch(p, { profileId: 'dev', pageByProfile: {} }, firefox, win()).go).toBeNull();
  });

  it('fallback "stay" leaves the page alone', () => {
    const st = config([{ match: { wmClass: 'firefox' }, pageId: 'h2' }], { mode: 'stay' });
    const back: ReturnPoint = {
      origin: { profileId: 'home', pageId: 'h1' },
      at: { profileId: 'home', pageId: 'h2' },
    };
    expect(
      decideSwitch(st, { profileId: 'home', pageByProfile: { home: 'h2' } }, firefox, win(), back)
        .go,
    ).toBeNull();
  });
});

describe('createAutoSwitch', () => {
  beforeEach(() => {
    vi.useFakeTimers(); // the settle delay and the focus popup
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(
    rules: ContextRule[],
    opts: { enabled?: boolean; busy?: () => boolean; fallback?: Config['contextFallback'] } = {},
  ) {
    const sent: ClientMessage[] = [];
    const cfg = createConfigStore({
      send: (m) => {
        sent.push(m);
        return true;
      },
    });
    cfg.getState().receive({ type: 'config', config: config(rules, opts.fallback) });
    const focus = createFocusStore();
    const nav = createNavStore();
    let t = 1000;
    const auto = createAutoSwitch({
      focus,
      config: cfg,
      nav,
      enabled: () => opts.enabled ?? true,
      busy: opts.busy ?? (() => false),
      now: () => t,
    });
    const send = (w: WindowInfo | null) =>
      focus.getState().receive({ type: 'context', shellAvailable: true, window: w });
    /** Focus `w` and let it settle. */
    const focusOn = (w: WindowInfo | null) => {
      send(w);
      vi.advanceTimersByTime(SETTLE_MS);
    };
    const shown = () => {
      const n = nav.getState();
      return n.profileId ? `${n.profileId}/${n.pageByProfile[n.profileId]}` : null;
    };
    return { sent, cfg, nav, focus, auto, send, focusOn, shown, tick: (ms: number) => (t += ms) };
  }

  it('switches the page locally when focus moves, never the profile or the config', () => {
    const s = setup([
      { match: { wmClass: 'firefox' }, pageId: 'h2' },
      { match: { wmClass: 'slack' }, pageId: 'h3' },
      { match: { wmClass: 'code' }, pageId: 'd1' },
    ]);
    s.focusOn(win()); // first context: never a switch
    expect(s.nav.getState().pageByProfile).toEqual({});
    s.focusOn(firefox);
    expect(s.nav.getState().pageByProfile).toEqual({ home: 'h2' });
    expect(s.sent).toEqual([]);
    s.focusOn(slack);
    expect(s.shown()).toBe('home/h3');
    s.focusOn(win()); // only Dev has a rule for it: the fallback answers
    expect(s.nav.getState().profileId).toBe('home');
    expect(s.shown()).not.toBe('dev/d1');
    expect(s.sent).toEqual([]);
    expect(s.cfg.getState().config?.activeProfileId).toBe('home');
  });

  it('waits for focus to settle and acts on the newest window (Alt+Tab past a rule app)', () => {
    const s = setup([{ match: { wmClass: 'spotify' }, pageId: 'h2' }]);
    s.focusOn(win());
    s.send(spotify);
    vi.advanceTimersByTime(SETTLE_MS - 50);
    expect(s.shown()).toBeNull();
    s.send(firefox); // passed Spotify on the way
    vi.advanceTimersByTime(SETTLE_MS);
    expect(s.shown()).toBeNull();
    s.send(spotify);
    vi.advanceTimersByTime(SETTLE_MS - 1);
    expect(s.shown()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(s.shown()).toBe('home/h2');
  });

  it('cancels a pending switch on edit mode, manual navigation and disconnect', () => {
    const s = setup([{ match: { wmClass: 'spotify' }, pageId: 'h2' }]);
    s.focusOn(win());
    s.send(spotify);
    s.cfg.getState().edit();
    vi.advanceTimersByTime(SETTLE_MS);
    expect(s.shown()).toBeNull();
    s.cfg.getState().discard();

    s.focusOn(win());
    s.send(spotify);
    s.nav.getState().setPage('home', 'h3'); // a swipe
    vi.advanceTimersByTime(SETTLE_MS);
    expect(s.shown()).toBe('home/h3');

    s.focusOn(win());
    s.send(spotify);
    s.focus.getState().reset();
    vi.advanceTimersByTime(SETTLE_MS);
    expect(s.shown()).toBe('home/h3');
  });

  it('ignores no window: VS Code → overview → VS Code does not jump', () => {
    const s = setup([{ match: { wmClass: 'firefox' }, pageId: 'h2' }], {
      fallback: { mode: 'page', pageId: 'h3' },
    });
    s.focusOn(win());
    s.focusOn(null);
    s.focusOn(win());
    expect(s.shown()).toBeNull();
    // Overview, then a different app: that one counts.
    s.focusOn(null);
    s.focusOn(firefox);
    expect(s.shown()).toBe('home/h2');
    // Pending Firefox → VS Code, but focus ends in the overview: nothing happens.
    s.send(win());
    s.send(null);
    vi.advanceTimersByTime(SETTLE_MS);
    expect(s.shown()).toBe('home/h2');
  });

  it('goes back after a chain of rule switches, and the mark follows', () => {
    const s = setup([
      { match: { wmClass: 'spotify' }, pageId: 'h2' },
      { match: { wmClass: 'slack' }, pageId: 'h3' },
    ]);
    s.nav.getState().setPage('home', 'h1');
    s.focusOn(win());
    s.focusOn(spotify);
    expect(s.shown()).toBe('home/h2');
    expect(s.auto.mark.getState().mark).toEqual({
      profileId: 'home',
      pageId: 'h2',
      by: 'rule',
      app: 'Spotify',
    });
    s.focusOn(slack);
    expect(s.shown()).toBe('home/h3');
    // A dialog of Slack: not a focus change.
    s.focusOn({ ...slack, id: '44', title: 'Preferences' });
    expect(s.shown()).toBe('home/h3');
    s.focusOn(win());
    expect(s.shown()).toBe('home/h1');
    expect(s.auto.mark.getState().mark).toMatchObject({ pageId: 'h1', by: 'fallback' });
  });

  it('a manual navigation forgets the return point and hides the mark', () => {
    const s = setup([{ match: { wmClass: 'spotify' }, pageId: 'h2' }]);
    s.nav.getState().setPage('home', 'h1');
    s.focusOn(win());
    s.focusOn(spotify);
    s.auto.noteManual();
    s.nav.getState().setPage('home', 'h3');
    s.nav.getState().setPage('home', 'h2'); // and back to the rule's page by hand
    expect(s.auto.mark.getState().mark).toBeNull();
    s.tick(MANUAL_PAUSE_MS);
    s.focusOn(win());
    expect(s.shown()).toBe('home/h2');
  });

  it('still switches while a tile reorder is being saved (no dependency on quickSave)', () => {
    const s = setup([{ match: { wmClass: 'code' }, pageId: 'h2' }]);
    s.focusOn(firefox);
    expect(s.cfg.getState().quickSave({ ...s.cfg.getState().config! })).toBe(true);
    s.focusOn(win());
    expect(s.shown()).toBe('home/h2');
  });

  it('waits while a finger is on the deck (swipe or tile drag)', () => {
    let pressed = true;
    const s = setup([{ match: { wmClass: 'code' }, pageId: 'h2' }], { busy: () => pressed });
    s.focusOn(firefox);
    s.focusOn(win());
    expect(s.nav.getState().profileId).toBeNull();
    pressed = false;
    s.focusOn(firefox);
    s.focusOn(win());
    expect(s.shown()).toBe('home/h2');
  });

  it('pauses after a manual page change, and stays off when disabled or editing', () => {
    expect(MANUAL_PAUSE_MS).toBeLessThanOrEqual(3000);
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

    const off = setup(rules, { enabled: false });
    off.focusOn(win());
    off.focusOn(firefox);
    expect(off.nav.getState().pageByProfile).toEqual({});

    const editing = setup(rules);
    editing.cfg.getState().edit();
    editing.focusOn(win());
    editing.focusOn(firefox);
    expect(editing.nav.getState().pageByProfile).toEqual({});
  });

  it('calls the real setTimeout unbound (no "Illegal invocation")', () => {
    vi.useRealTimers();
    const spy = vi.spyOn(globalThis, 'setTimeout');
    const s = setup([]);
    s.send(win());
    s.send(firefox);
    expect(spy).toHaveBeenCalledWith(expect.any(Function), SETTLE_MS);
    s.auto.stop();
    spy.mockRestore();
  });
});
