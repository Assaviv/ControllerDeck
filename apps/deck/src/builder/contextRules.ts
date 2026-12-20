import type { Config, ContextRule } from '@controllerdeck/protocol';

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
