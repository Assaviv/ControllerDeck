import type { ReactNode } from 'react';

export const inputCls =
  'w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-3 text-base outline-none focus:border-sky-400 aria-[invalid=true]:border-rose-500';

/** Label (from the schema's `description`), required/optional tag, hint and inline error. */
export function FieldShell(props: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: ReactNode;
  /** Use a <fieldset>/<legend> (groups of buttons) instead of a <label>. */
  group?: boolean;
}) {
  const head = (
    <>
      <span className="font-medium">{props.label}</span>
      {props.required ? (
        <span className="ml-2 text-xs text-amber-300">required</span>
      ) : (
        <span className="ml-2 text-xs text-slate-500">optional</span>
      )}
    </>
  );
  const tail = (
    <>
      {props.hint && !props.error && <p className="mt-1 text-sm text-slate-400">{props.hint}</p>}
      {props.error && (
        <p id={`${props.id}-error`} role="alert" className="mt-1 text-sm text-rose-300">
          {props.error}
        </p>
      )}
    </>
  );
  if (props.group) {
    return (
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2">{head}</legend>
        {props.children}
        {tail}
      </fieldset>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={props.id}>{head}</label>
      {props.children}
      {tail}
    </div>
  );
}

/** Big on/off switch. */
export function Switch(props: {
  id?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      id={props.id}
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.checked)}
      className={`relative h-9 w-16 shrink-0 rounded-full transition-colors disabled:opacity-40 ${
        props.checked ? 'bg-emerald-500' : 'bg-slate-600'
      }`}
    >
      <span
        className={`absolute top-1 h-7 w-7 rounded-full bg-white shadow transition-all ${
          props.checked ? 'left-8' : 'left-1'
        }`}
      />
    </button>
  );
}

/** `play-pause` → `Play pause`, `--continue` → `Continue`, `` → `Default`. */
export function humanize(v: unknown): string {
  const s = String(v).replace(/^-+/, '').replace(/[-_]+/g, ' ').trim();
  if (!s) return 'Default';
  return s[0]!.toUpperCase() + s.slice(1);
}
