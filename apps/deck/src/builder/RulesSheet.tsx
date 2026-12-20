import { useState } from 'react';
import { nanoid } from 'nanoid';
import { ArrowDown, ArrowUp, Crosshair, Plus, Trash2 } from 'lucide-react';
import { ContextRule, type Config, type WindowInfo } from '@controllerdeck/protocol';
import { Sheet } from './Sheet';
import { inputCls } from './form/ui';
import { addRule, deleteRule, moveRule, updateRule, withMatch } from './contextRules';
import { appKeyOf, badRegex, matchRule } from '../state/rules';
import { shortAppName, useFocus } from '../state/focus';

const iconBtn = 'rounded-lg bg-slate-800 p-2 disabled:opacity-30';
const labelCls = 'text-xs font-medium tracking-wide text-slate-400 uppercase';

/** Why a rule can't be saved, in words, or undefined when it is fine. */
function problem(rule: ContextRule): string | undefined {
  if (!rule.match.wmClass && !rule.match.titleRegex) return 'Needs an app or a title pattern.';
  const regex = badRegex(rule.match.titleRegex);
  if (regex) return `${regex}.`;
  const parsed = ContextRule.safeParse(rule);
  return parsed.success ? undefined : parsed.error.issues[0]?.message;
}

function RuleCard(props: {
  rule: ContextRule;
  index: number;
  count: number;
  draft: Config;
  window: WindowInfo | null;
  /** This rule is the one the focused window matches now. */
  active: boolean;
  onChange: (next: Config | null) => void;
  onMove: (delta: -1 | 1) => void;
  onDelete: () => void;
  /** Stable id for this rule's form fields (survives reordering). */
  uid: string;
}) {
  const { rule, index: i, draft } = props;
  const set = (r: ContextRule) => props.onChange(updateRule(draft, i, r));
  const err = problem(rule);
  const regexBad = !!badRegex(rule.match.titleRegex);
  const id = `rule-${props.uid}`;
  return (
    <li
      className={`rounded-2xl bg-slate-800/50 p-3 ring-1 ${props.active ? 'ring-emerald-500/70' : 'ring-slate-700/60'}`}
      data-testid="context-rule"
    >
      {/* Portrait: fields stacked. Landscape / wide: app and title side by side, page below. */}
      <div className="grid gap-3 land:grid-cols-2 md:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-app`} className={labelCls}>
            App (wmClass or app id)
          </label>
          <div className="flex gap-2">
            <input
              id={`${id}-app`}
              className={`${inputCls} min-w-0 flex-1 py-2`}
              placeholder="e.g. code"
              maxLength={128}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={rule.match.wmClass ?? ''}
              onChange={(e) => set(withMatch(rule, 'wmClass', e.target.value))}
            />
            <button
              type="button"
              aria-label="Use current window"
              title={props.window ? `Use ${shortAppName(props.window)}` : 'No focused window'}
              className={`${iconBtn} px-3`}
              disabled={!props.window || !appKeyOf(props.window)}
              onClick={() =>
                props.window && set(withMatch(rule, 'wmClass', appKeyOf(props.window)))
              }
            >
              <Crosshair className="h-5 w-5" />
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-title`} className={labelCls}>
            Title pattern (optional)
          </label>
          <input
            id={`${id}-title`}
            className={`${inputCls} py-2 font-mono text-sm`}
            placeholder="regex, e.g. ControllerDeck"
            maxLength={256}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={regexBad || undefined}
            value={rule.match.titleRegex ?? ''}
            onChange={(e) => set(withMatch(rule, 'titleRegex', e.target.value))}
          />
        </div>
        <div className="flex items-end gap-2 land:col-span-2 md:col-span-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <label htmlFor={`${id}-page`} className={labelCls}>
              Show page
            </label>
            <select
              id={`${id}-page`}
              className={`${inputCls} py-2`}
              value={rule.pageId}
              onChange={(e) => set({ ...rule, pageId: e.target.value })}
            >
              {draft.profiles.map((p) => (
                <optgroup key={p.id} label={p.name}>
                  {p.pages.map((g) => (
                    <option key={g.id} value={g.id}>
                      {draft.profiles.length > 1 ? `${p.name} › ${g.name}` : g.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <button
            aria-label={`Move rule ${i + 1} up`}
            className={iconBtn}
            disabled={i === 0}
            onClick={() => props.onMove(-1)}
          >
            <ArrowUp className="h-5 w-5" />
          </button>
          <button
            aria-label={`Move rule ${i + 1} down`}
            className={iconBtn}
            disabled={i === props.count - 1}
            onClick={() => props.onMove(1)}
          >
            <ArrowDown className="h-5 w-5" />
          </button>
          <button
            aria-label={`Delete rule ${i + 1}`}
            className={`${iconBtn} text-rose-300`}
            onClick={props.onDelete}
          >
            <Trash2 className="h-5 w-5" />
          </button>
        </div>
      </div>
      {err ? (
        <p role="alert" className="mt-2 text-sm text-rose-300">
          {err}
        </p>
      ) : (
        props.active && <p className="mt-2 text-sm text-emerald-300">Matches the focused window</p>
      )}
    </li>
  );
}

/**
 * Edit mode: context rules ("when VS Code is focused, show page Dev"). First match wins, so
 * the order matters. Changes go to the draft; Save in the edit bar writes them, which the
 * pinned footer says next to its Done button (Done just returns to the editor).
 */
export function RulesSheet(props: {
  draft: Config;
  onDraft: (next: Config) => void;
  /** New rules point here by default (the page being edited). */
  currentPageId: string;
  onClose: () => void;
}) {
  const { draft } = props;
  const ctx = useFocus((s) => s.ctx);
  const win = ctx?.window ?? null;
  const apply = (next: Config | null) => next && props.onDraft(next);
  const live = matchRule(draft.contextRules, win);
  const rules = draft.contextRules;

  // Rules have no id in the config. Client-side keys follow them through add / move /
  // delete, so React keeps each card (and the focused field) with its rule. Anything else
  // that changes the count (a deleted page dropping its rules) just starts fresh keys.
  const [keys, setKeys] = useState(() => rules.map(() => nanoid()));
  if (keys.length !== rules.length) setKeys(rules.map(() => nanoid()));
  const withKeys = (next: Config | null, update: (k: string[]) => string[]) => {
    if (!next) return;
    setKeys((k) => update([...k]));
    apply(next);
  };

  return (
    <Sheet
      title="Auto-switch rules"
      onClose={props.onClose}
      wide
      footer={
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-slate-400">
            Changes are kept in this edit. Tap{' '}
            <span className="font-medium text-slate-200">Save</span> in the edit bar to store them
            on the PC.
          </p>
          <button
            className="shrink-0 rounded-xl bg-sky-600 px-6 py-3 font-medium"
            onClick={props.onClose}
          >
            Done
          </button>
        </div>
      }
    >
      <p className="mb-3 text-sm text-slate-400">
        When the PC focuses a matching window, the deck shows the page. The first matching rule
        wins. Turn it off for this device in Settings.
      </p>
      <p className="mb-3 truncate text-sm" data-testid="rules-focused">
        <span className="text-slate-400">Focused now: </span>
        {!ctx
          ? '…'
          : !ctx.shellAvailable
            ? 'GNOME extension not available'
            : win
              ? `${shortAppName(win)} (${appKeyOf(win) || 'no app id'})`
              : 'no window'}
      </p>
      {rules.length === 0 ? (
        <p className="rounded-xl bg-slate-800/50 p-4 text-center text-slate-400">No rules yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rules.map((rule, i) => (
            <RuleCard
              key={keys[i] ?? i}
              uid={keys[i] ?? String(i)}
              rule={rule}
              index={i}
              count={rules.length}
              draft={draft}
              window={win}
              active={rule === live}
              onChange={apply}
              onMove={(d) =>
                withKeys(moveRule(draft, i, d), (k) => {
                  [k[i], k[i + d]] = [k[i + d]!, k[i]!];
                  return k;
                })
              }
              onDelete={() => withKeys(deleteRule(draft, i), (k) => k.filter((_, j) => j !== i))}
            />
          ))}
        </ul>
      )}
      <button
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 py-3"
        onClick={() => {
          const app = win ? appKeyOf(win) : '';
          // Prefilled from the focused window, so "focus the app, add a rule" is one tap.
          withKeys(
            addRule(draft, {
              match: app ? { wmClass: app } : {},
              pageId: props.currentPageId,
            }),
            (k) => [...k, nanoid()],
          );
        }}
      >
        <Plus className="h-5 w-5" />
        {win && appKeyOf(win) ? `Add rule for ${shortAppName(win)}` : 'Add rule'}
      </button>
    </Sheet>
  );
}
