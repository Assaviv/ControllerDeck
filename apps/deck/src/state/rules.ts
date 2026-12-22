import { createStore, type StoreApi } from 'zustand';
import {
  titleRegexProblem,
  type Config,
  type ContextFallback,
  type ContextRule,
  type WindowInfo,
} from '@controllerdeck/protocol';
import type { ConfigState } from './config';
import { focusMoved, shortAppName, type FocusState } from './focus';
import { profileOfPage, shownPage, viewedProfile, type NavState, type NavView } from './nav';

/**
 * A manual swipe or "Go to page" pauses auto-switching this long, so the deck doesn't fight
 * the user. Short: the pause only has to cover the focus changes the swipe raced with.
 */
export const MANUAL_PAUSE_MS = 2_000;

/**
 * Focus must rest this long before the deck acts, and then it acts on the newest window:
 * Alt+Tab past Spotify doesn't flash the Media page.
 */
export const SETTLE_MS = 300;

/**
 * Titles are matched on their first 256 characters only: together with the schema refusing
 * nested repeats and back-references, no pattern can stall the deck on a long title.
 */
export const TITLE_MATCH_LEN = 256;

// Compiled patterns by source, so matching doesn't recompile on every focus change.
// `null` = the pattern doesn't compile or is refused as too slow (the rule never matches).
const compiled = new Map<string, RegExp | null>();

function regex(src: string): RegExp | null {
  let re = compiled.get(src);
  if (re === undefined) {
    try {
      re = titleRegexProblem(src) ? null : new RegExp(src, 'i');
    } catch {
      re = null;
    }
    // The editor checks every keystroke's partial pattern: start over rather than grow forever.
    if (compiled.size >= 512) compiled.clear();
    compiled.set(src, re);
  }
  return re;
}

/** Why `src` is not a usable title pattern, or undefined (shown in the editor; Save refuses it too). */
export function badRegex(src: string | undefined): string | undefined {
  return src ? titleRegexProblem(src) : undefined;
}

/** The app part of a window: `Code` and `code.desktop` both read as `code`. */
function appKeys(w: WindowInfo): string[] {
  return [w.wmClass, w.appId?.replace(/\.desktop$/, '')]
    .filter((v): v is string => !!v)
    .map((v) => v.toLowerCase());
}

/** Does `rule` match window `w`? With both an app and a title pattern, both must match. */
export function ruleMatches(rule: ContextRule, w: WindowInfo): boolean {
  const { wmClass, titleRegex } = rule.match;
  if (!wmClass && !titleRegex) return false;
  if (wmClass && !appKeys(w).includes(wmClass.trim().toLowerCase())) return false;
  if (titleRegex) {
    const re = regex(titleRegex);
    if (!re || !re.test(w.title.slice(0, TITLE_MATCH_LEN))) return false;
  }
  return true;
}

/** The first rule that matches `w` (rule order is priority), if any. */
export function matchRule(
  rules: readonly ContextRule[],
  w: WindowInfo | null,
): ContextRule | undefined {
  return w ? rules.find((r) => ruleMatches(r, w)) : undefined;
}

/**
 * Same app (a dialog, a second window): compared by app keys, not window ids. Windows with
 * neither a wmClass nor an app id can't be told apart, so they never count as the same app.
 */
export function sameApp(a: WindowInfo, b: WindowInfo): boolean {
  const key = appKeys(a).join('|');
  return key !== '' && key === appKeys(b).join('|');
}

/** What a window would fill in as a rule's app: its wmClass, else its app id without `.desktop`. */
export function appKeyOf(w: WindowInfo): string {
  return w.wmClass || w.appId?.replace(/\.desktop$/, '') || '';
}

export interface SwitchTarget {
  profileId: string;
  pageId: string;
}

/** The rules of one profile: those that show one of its pages, in priority order. */
export function rulesOf(config: Config, profileId: string | undefined): ContextRule[] {
  return config.contextRules.filter((r) => profileOfPage(config, r.pageId) === profileId);
}

/**
 * The fallback in force in a profile: its own, else the config-wide one from before profiles had
 * theirs (unless that shows another profile's page), else `back`.
 */
export function fallbackOf(config: Config, profileId: string | undefined): ContextFallback {
  const own = config.profiles.find((p) => p.id === profileId)?.contextFallback;
  if (own) return own;
  const shared = config.contextFallback;
  if (shared && (!shared.pageId || profileOfPage(config, shared.pageId) === profileId)) {
    return shared;
  }
  return { mode: 'back' };
}

/**
 * Where "back" returns to: `origin` is the page shown before the first automatic switch of
 * a chain, `at` the page the latest one chose. Only good while the deck still shows `at`.
 */
export interface ReturnPoint {
  origin: SwitchTarget;
  at: SwitchTarget;
}

export interface Decision {
  /** The page to show, and whether a rule or the fallback chose it; null = stay. */
  go: (SwitchTarget & { by: 'rule' | 'fallback' }) | null;
  /** The return point from now on. */
  back: ReturnPoint | null;
}

const same = (a: SwitchTarget | undefined, b: SwitchTarget) =>
  !!a && a.profileId === b.profileId && a.pageId === b.pageId;

/** The profile and page this device shows, if any. */
export function shownTarget(config: Config, nav: NavView): SwitchTarget | undefined {
  const profileId = viewedProfile(config, nav)?.id;
  const pageId = shownPage(config, nav)?.id;
  return profileId && pageId ? { profileId, pageId } : undefined;
}

/**
 * What focus moving from `prev` to `next` should do (pure). Only a real focus change counts
 * (a title update in the same window doesn't), so a user who swipes away from the rule's page
 * stays there until they focus another window; no window (overview, desktop) counts as
 * nothing. Rules come first; the fallback only answers a window of a *different* app, so a
 * dialog of the focused app never moves the deck.
 *
 * Only the shown profile's rules and fallback count: focus never moves a phone to another
 * profile.
 *
 * Fallback `back` with chained rules (Essentials → Spotify: Media → Slack: Chat → VS Code)
 * returns to Essentials, the page from before the first automatic switch: the user's own
 * choice, not a page a rule picked on the way.
 */
export function decideSwitch(
  config: Config,
  nav: NavView,
  prev: WindowInfo | null | undefined,
  next: WindowInfo | null,
  back: ReturnPoint | null = null,
): Decision {
  if (!next || !focusMoved(prev, next)) return { go: null, back };
  const shown = shownTarget(config, nav);
  // The user moved since the last automatic switch: that return point no longer applies.
  const live = back && same(shown, back.at) ? back : null;

  const profileId = viewedProfile(config, nav)?.id;
  if (!profileId) return { go: null, back: live };
  const rule = matchRule(rulesOf(config, profileId), next);
  if (rule) {
    const target = { profileId, pageId: rule.pageId };
    if (same(shown, target)) return { go: null, back: live };
    const origin = live?.origin ?? shown;
    return { go: { ...target, by: 'rule' }, back: origin ? { origin, at: target } : null };
  }

  if (prev && sameApp(prev, next)) return { go: null, back };
  const fallback = fallbackOf(config, profileId);
  if (fallback.mode === 'stay') return { go: null, back: null };
  let target: SwitchTarget | undefined;
  if (fallback.mode === 'back') {
    target = live?.origin;
    // The page may have been deleted (or moved to another profile) since.
    if (target && profileOfPage(config, target.pageId) !== target.profileId) target = undefined;
  } else if (fallback.pageId) {
    target = { profileId, pageId: fallback.pageId };
  }
  if (!target || same(shown, target)) return { go: null, back: null };
  return { go: { ...target, by: 'fallback' }, back: null };
}

/** The page an automatic switch is showing, for the small "auto" mark by the page dots. */
export interface AutoMark extends SwitchTarget {
  /** The app that caused it ("Spotify"). */
  app: string;
  by: 'rule' | 'fallback';
}

export interface AutoSwitchDeps {
  focus: StoreApi<FocusState>;
  config: StoreApi<ConfigState>;
  nav: StoreApi<NavState>;
  /** This device's "Auto-switch pages" setting. */
  enabled: () => boolean;
  /**
   * True while the user is touching the deck (a page swipe, a tile drag): switching then
   * would move the page out from under the finger.
   */
  busy?: () => boolean;
  now?: () => number;
}

const navKey = (v: NavView) => `${v.profileId ?? ''}\0${JSON.stringify(v.pageByProfile)}`;

/**
 * Follows the PC's focus: once focus has rested on a window for SETTLE_MS, a matching rule
 * shows its page, else the fallback applies (see decideSwitch). Never while editing, offline, or while the user is touching the deck.
 *
 * Any navigation not made here (a swipe, a "Go to page", the editor, a profile pick) cancels
 * a pending switch and forgets the return point and the "auto" mark.
 */
export function createAutoSwitch(deps: AutoSwitchDeps) {
  const now = deps.now ?? Date.now;
  let pausedUntil = 0;
  /** The window the last settled decision saw (never null: no window is ignored). */
  let last: WindowInfo | undefined;
  let back: ReturnPoint | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let applying = false;
  const mark = createStore<{ mark: AutoMark | null }>()(() => ({ mark: null }));

  // Plain calls: browsers throw "Illegal invocation" for `obj.set = setTimeout; obj.set()`.
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const forget = () => {
    back = null;
    if (mark.getState().mark) mark.setState({ mark: null });
  };

  const settle = () => {
    timer = undefined;
    const next = deps.focus.getState().ctx?.window;
    // Ended in the overview / on the desktop: keep comparing with the last real window, so
    // VS Code → overview → VS Code is no change at all.
    if (!next) return;
    const prev = last;
    last = next;
    const { config, draft, stale } = deps.config.getState();
    if (!config || draft || stale || !deps.enabled() || now() < pausedUntil) return;
    if (deps.busy?.()) return;
    const d = decideSwitch(config, deps.nav.getState(), prev, next, back);
    back = d.back;
    if (!d.go) return;
    const { profileId, pageId, by } = d.go;
    applying = true;
    try {
      deps.nav.getState().setPage(profileId, pageId);
    } finally {
      applying = false;
    }
    mark.setState({ mark: { profileId, pageId, by, app: shortAppName(next) } });
  };

  const offFocus = deps.focus.subscribe((s, before) => {
    if (s.ctx === before.ctx) return;
    if (!s.ctx) {
      // Disconnected: nothing pending survives, and the next context is a fresh start.
      cancel();
      last = undefined;
      return;
    }
    // The first context after starting is not a focus change: keep the page the user had.
    if (!before.ctx) {
      last = s.ctx.window ?? undefined;
      return;
    }
    if (!s.ctx.window) return;
    cancel();
    timer = setTimeout(settle, SETTLE_MS);
  });
  const offConfig = deps.config.subscribe((s) => {
    if (s.draft || s.stale) cancel();
  });
  const offNav = deps.nav.subscribe((s, before) => {
    if (applying || navKey(s) === navKey(before)) return;
    cancel();
    forget();
  });

  return {
    /** The user changed page themselves: hold auto-switching for MANUAL_PAUSE_MS. */
    noteManual() {
      pausedUntil = now() + MANUAL_PAUSE_MS;
      cancel();
      forget();
    },
    /** What the "auto" mark shows (null after a manual navigation). */
    mark,
    stop() {
      cancel();
      offFocus();
      offConfig();
      offNav();
    },
  };
}
