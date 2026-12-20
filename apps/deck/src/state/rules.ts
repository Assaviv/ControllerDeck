import type { StoreApi } from 'zustand';
import {
  titleRegexProblem,
  type Config,
  type ContextRule,
  type WindowInfo,
} from '@controllerdeck/protocol';
import type { ConfigState } from './config';
import { focusMoved, type FocusState } from './focus';
import { profileOfPage, viewedProfile, type NavState, type NavView } from './nav';

/** A manual swipe or "Go to page" pauses auto-switching this long, so the deck doesn't fight the user. */
export const MANUAL_PAUSE_MS = 10_000;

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

/** What a window would fill in as a rule's app: its wmClass, else its app id without `.desktop`. */
export function appKeyOf(w: WindowInfo): string {
  return w.wmClass || w.appId?.replace(/\.desktop$/, '') || '';
}

export interface SwitchTarget {
  profileId: string;
  pageId: string;
}

/**
 * Where focus moving from `prev` to `next` should take the deck, or null to stay. Only a
 * real focus change counts (a title update in the same window doesn't), so a user who
 * swipes away from the rule's page stays there until they focus another window.
 */
export function decideSwitch(
  config: Config,
  nav: NavView,
  prev: WindowInfo | null | undefined,
  next: WindowInfo | null,
): SwitchTarget | null {
  if (!focusMoved(prev, next)) return null;
  const rule = matchRule(config.contextRules, next);
  if (!rule) return null;
  const profileId = profileOfPage(config, rule.pageId);
  if (!profileId) return null;
  const shown =
    profileId === viewedProfile(config, nav)?.id && nav.pageByProfile[profileId] === rule.pageId;
  return shown ? null : { profileId, pageId: rule.pageId };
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

/**
 * Follows the PC's focus: when a different window gets focus and a context rule matches it,
 * show the rule's page. A page in another profile switches this device's profile too (local,
 * like picking a profile in Settings; the config is not written). Never while editing,
 * offline, or while the user is touching the deck.
 */
export function createAutoSwitch(deps: AutoSwitchDeps) {
  const now = deps.now ?? Date.now;
  let pausedUntil = 0;

  const onFocus = (s: FocusState, before: FocusState) => {
    // The first context after starting is not a focus change: keep the page the user had.
    if (s.ctx === before.ctx || !before.ctx || !s.ctx) return;
    const { config, draft, stale } = deps.config.getState();
    if (!config || draft || stale || !deps.enabled() || now() < pausedUntil) return;
    if (deps.busy?.()) return;
    const target = decideSwitch(config, deps.nav.getState(), before.ctx.window, s.ctx.window);
    if (target) deps.nav.getState().setPage(target.profileId, target.pageId);
  };

  const off = deps.focus.subscribe(onFocus);
  return {
    /** The user changed page themselves: hold auto-switching for MANUAL_PAUSE_MS. */
    noteManual() {
      pausedUntil = now() + MANUAL_PAUSE_MS;
    },
    stop: off,
  };
}
