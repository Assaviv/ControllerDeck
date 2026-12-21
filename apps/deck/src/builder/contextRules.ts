import type { Config, ContextFallback, ContextRule, WindowInfo } from '@controllerdeck/protocol';
import { appKeyOf } from '../state/rules';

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

export function deleteRule(c: Config, index: number): Config | null {
  if (!c.contextRules[index]) return null;
  return { ...c, contextRules: c.contextRules.filter((_, i) => i !== index) };
}

export function moveRule(c: Config, index: number, delta: -1 | 1): Config | null {
  const to = index + delta;
  if (!c.contextRules[index] || !c.contextRules[to]) return null;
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
 * Sets what happens when no rule matches. `page` without a page keeps the one picked
 * before, else `defaultPageId` (the page being edited); other modes drop the page, so the
 * config only says what it means.
 */
export function setFallback(
  c: Config,
  mode: ContextFallback['mode'],
  defaultPageId: string,
  pageId?: string,
): Config {
  if (mode !== 'page') return { ...c, contextFallback: { mode } };
  const page = pageId ?? c.contextFallback?.pageId ?? defaultPageId;
  return { ...c, contextFallback: { mode, pageId: page } };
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
