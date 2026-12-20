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
  if (badRegex(rule.match.titleRegex))
    return 'The title pattern is not a valid regular expression.';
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
}) {
  const { rule, index: i, draft } = props;
  const set = (r: ContextRule) => props.onChange(updateRule(draft, i, r));
  const err = problem(rule);
  const regexBad = badRegex(rule.match.titleRegex);
  const id = `rule-${i}`;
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
            onClick={() => props.onChange(moveRule(draft, i, -1))}
          >
            <ArrowUp className="h-5 w-5" />
          </button>
          <button
            aria-label={`Move rule ${i + 1} down`}
            className={iconBtn}
            disabled={i === props.count - 1}
            onClick={() => props.onChange(moveRule(draft, i, 1))}
          >
            <ArrowDown className="h-5 w-5" />
          </button>
          <button
            aria-label={`Delete rule ${i + 1}`}
            className={`${iconBtn} text-rose-300`}
            onClick={() => props.onChange(deleteRule(draft, i))}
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
 * the order matters. Changes go to the draft; Save in the edit bar writes them.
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

  return (
    <Sheet title="Auto-switch rules" onClose={props.onClose} wide>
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
      {draft.contextRules.length === 0 ? (
        <p className="rounded-xl bg-slate-800/50 p-4 text-center text-slate-400">No rules yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {draft.contextRules.map((rule, i) => (
            <RuleCard
              // Rules have no id; the index is their identity (and their priority).
              key={i}
              rule={rule}
              index={i}
              count={draft.contextRules.length}
              draft={draft}
              window={win}
              active={rule === live}
              onChange={apply}
            />
          ))}
        </ul>
      )}
      <button
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 py-3"
        onClick={() => {
          const app = win ? appKeyOf(win) : '';
          // Prefilled from the focused window, so "focus the app, add a rule" is one tap.
          apply(
            addRule(draft, {
              match: app ? { wmClass: app } : {},
              pageId: props.currentPageId,
            }),
          );
        }}
      >
        <Plus className="h-5 w-5" />
        {win && appKeyOf(win) ? `Add rule for ${shortAppName(win)}` : 'Add rule'}
      </button>
    </Sheet>
  );
}
