import { ArrowDown, ArrowUp, Clock, Plus, Trash2 } from 'lucide-react';
import { useCatalog, useUnavailable } from '../../state/catalog';
import { TileIcon } from '../../ui/icons';
import { ActionPicker } from '../ActionPicker';
import { defaultsFor, type FieldErrors } from '../validate';
import { SchemaForm } from './SchemaForm';
import { inputCls } from './ui';

type Step = { connector?: string; params?: Record<string, unknown>; delayMs?: number };

const QUICK_WAITS = [100, 250, 500, 1000, 2000];
const MAX_STEPS = 20;

function StepBody(props: {
  step: Step;
  index: number;
  path: string;
  errors: FieldErrors;
  onChange: (s: Step) => void;
}) {
  const { step, index, path, errors } = props;
  const byId = useCatalog((s) => s.byId);
  const unavailable = useUnavailable(
    step.connector ? { connector: step.connector, params: step.params ?? {} } : undefined,
  );

  if ('delayMs' in step) {
    const id = `${path}-wait`;
    const error = errors[`${path}.delayMs`];
    return (
      <div className="flex flex-col gap-2">
        <label htmlFor={id} className="font-medium">
          Wait (milliseconds; 1000 = 1 second)
        </label>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={0}
          max={10000}
          className={inputCls}
          aria-invalid={!!error}
          value={typeof step.delayMs === 'number' ? step.delayMs : ''}
          onChange={(e) =>
            props.onChange({ delayMs: e.target.value === '' ? undefined : Number(e.target.value) })
          }
        />
        <div className="flex flex-wrap gap-2">
          {QUICK_WAITS.map((ms) => (
            <button
              key={ms}
              type="button"
              className="rounded-lg bg-slate-800 px-3 py-2 text-sm"
              onClick={() => props.onChange({ delayMs: ms })}
            >
              {ms >= 1000 ? `${ms / 1000} s` : `${ms} ms`}
            </button>
          ))}
        </div>
        {error && (
          <p role="alert" className="text-sm text-rose-300">
            {error}
          </p>
        )}
      </div>
    );
  }

  const entry = step.connector ? byId(step.connector) : undefined;
  if (!entry) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-amber-300">Choose what step {index + 1} does:</p>
        <ActionPicker
          exclude={['flow.sequence']}
          onPick={(e) => props.onChange({ connector: e.id, params: defaultsFor(e) })}
        />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <TileIcon name={entry.icon} className="h-5 w-5" />
        <span className="flex-1 font-medium">{entry.title}</span>
        <button
          type="button"
          className="rounded-lg bg-slate-800 px-3 py-2 text-sm"
          onClick={() => props.onChange({ connector: '', params: {} })}
        >
          Change
        </button>
      </div>
      {unavailable && <p className="text-sm text-amber-300">Not available: {unavailable}</p>}
      <SchemaForm
        entry={entry}
        value={step.params ?? {}}
        onChange={(params) => props.onChange({ connector: step.connector, params })}
        errors={errors}
        prefix={`${path}.params.`}
      />
    </div>
  );
}

/**
 * The steps of a sequence: each is an action (picked from the catalog, with its own form) or
 * a wait. Add, remove and reorder with the arrow buttons.
 */
export function SequenceField(props: {
  value: unknown[];
  onChange: (steps: Step[]) => void;
  errors: FieldErrors;
  path: string;
}) {
  const steps = props.value as Step[];
  const set = (i: number, s: Step) => props.onChange(steps.map((x, j) => (j === i ? s : x)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...steps];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    props.onChange(next);
  };
  const remove = (i: number) => props.onChange(steps.filter((_, j) => j !== i));
  const full = steps.length >= MAX_STEPS;

  return (
    <div className="flex flex-col gap-3">
      {steps.length === 0 && (
        <p className="text-sm text-slate-400">
          No steps yet. Add actions (and waits between them); they run one after another.
        </p>
      )}
      <ol className="flex flex-col gap-3">
        {steps.map((step, i) => (
          <li
            key={i}
            data-testid={`step-${i + 1}`}
            className="flex flex-col gap-3 rounded-xl border border-slate-700 bg-slate-950/40 p-3"
          >
            <div className="flex items-center gap-1">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-700 text-sm font-bold">
                {i + 1}
              </span>
              <span className="flex-1 pl-1 text-sm text-slate-400">
                {'delayMs' in step ? 'Wait' : 'Action'}
              </span>
              <button
                type="button"
                aria-label={`Move step ${i + 1} up`}
                disabled={i === 0}
                className="rounded-lg p-3 disabled:opacity-30"
                onClick={() => move(i, -1)}
              >
                <ArrowUp className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label={`Move step ${i + 1} down`}
                disabled={i === steps.length - 1}
                className="rounded-lg p-3 disabled:opacity-30"
                onClick={() => move(i, 1)}
              >
                <ArrowDown className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label={`Remove step ${i + 1}`}
                className="rounded-lg p-3 text-rose-300"
                onClick={() => remove(i)}
              >
                <Trash2 className="h-5 w-5" />
              </button>
            </div>
            <StepBody
              step={step}
              index={i}
              path={`${props.path}.${i}`}
              errors={props.errors}
              onChange={(s) => set(i, s)}
            />
          </li>
        ))}
      </ol>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={full}
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-slate-800 disabled:opacity-40"
          onClick={() => props.onChange([...steps, { connector: '', params: {} }])}
        >
          <Plus className="h-5 w-5" /> Add action
        </button>
        <button
          type="button"
          disabled={full}
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-slate-800 disabled:opacity-40"
          onClick={() => props.onChange([...steps, { delayMs: 500 }])}
        >
          <Clock className="h-5 w-5" /> Add wait
        </button>
      </div>
    </div>
  );
}
