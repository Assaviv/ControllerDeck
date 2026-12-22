import type { Config, ContextFallback, ContextRule, WindowInfo } from '@controllerdeck/protocol';
import { profileOfPage } from '../state/nav';
import { appKeyOf, fallbackOf } from '../state/rules';

/** Pure edits of `config.contextRules` (by index: rule order is their priority). */

export const MAX_RULES = 256;

export function addRule(c: Config, rule: ContextRule): Config | null {
  if (c.contextRules.length >= MAX_RULES) return null;
  return { ...c, contextRules: [...c.contextRules, rule] };
}

export function updateRule(c: Config, index: number, rule: ContextRule): Config | null {
  if (!c.contextRules[index]) return null;
  return { ...c, contextRules: c.contextRules.map((r, i) => (i === index ? rule : r)) };
}

/** Index of the same profile's next (or previous) rule, or null at the end. */
export function ruleBeside(c: Config, index: number, delta: -1 | 1): number | null {
  const own = c.contextRules[index];
  if (!own) return null;
  const profileId = profileOfPage(c, own.pageId);
  for (let i = index + delta; c.contextRules[i]; i += delta) {
    if (profileOfPage(c, c.contextRules[i]!.pageId) === profileId) return i;
  }
  return null;
}

export function deleteRule(c: Config, index: number): Config | null {
  if (!c.contextRules[index]) return null;
  return { ...c, contextRules: c.contextRules.filter((_, i) => i !== index) };
}

/** Swaps a rule with the one before or after it in the same profile (others keep their place). */
export function moveRule(c: Config, index: number, delta: -1 | 1): Config | null {
  const to = ruleBeside(c, index, delta);
  if (to === null) return null;
  const rules = [...c.contextRules];
  [rules[index], rules[to]] = [rules[to]!, rules[index]!];
  return { ...c, contextRules: rules };
}

/**
 * A rule with one match field changed. An emptied field is dropped (the schema has no empty
 * strings), so a rule may briefly have neither; the editor flags it and Save refuses it.
 */
export function withMatch(
  rule: ContextRule,
  field: 'wmClass' | 'titleRegex',
  value: string,
): ContextRule {
  const match = { ...rule.match };
  if (value) match[field] = value;
  else delete match[field];
  return { ...rule, match };
}

/**
 * Sets what happens in a profile when none of its rules match. `page` without a page keeps the one picked
 * before, else `defaultPageId` (the page being edited); other modes drop the page, so the
 * config only says what it means.
 */
export function setFallback(
  c: Config,
  profileId: string,
  mode: ContextFallback['mode'],
  defaultPageId: string,
  pageId?: string,
): Config {
  const page = pageId ?? fallbackOf(c, profileId).pageId ?? defaultPageId;
  const contextFallback = mode === 'page' ? { mode, pageId: page } : { mode };
  return {
    ...c,
    profiles: c.profiles.map((p) => (p.id === profileId ? { ...p, contextFallback } : p)),
  };
}

/**
 * A new rule for window `w` showing `pageId`: its app filled in when it has one (the user
 * then picks the page). Used by "Add rule" in the sheet and "Add rule for this window" in
 * Settings.
 */
export function ruleForWindow(w: WindowInfo | null, pageId: string): ContextRule {
  const app = w ? appKeyOf(w) : '';
  return { match: app ? { wmClass: app } : {}, pageId };
}
