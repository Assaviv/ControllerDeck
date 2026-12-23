import { useId } from 'react';
import type { CatalogEntry } from '@controllerdeck/protocol';
import { schemaOf, type FieldErrors, type JsonSchema } from '../validate';
import { FieldShell, Switch, humanize, inputCls } from './ui';
import { OptionsField } from './OptionsField';
import { KeyComboField } from './KeyComboField';
import { FolderField } from './FolderField';
import { SequenceField } from './SequenceField';
import { PageField } from './PageField';

type Params = Record<string, unknown>;

/** Hints that help a non-programmer fill a field. */
function hintFor(p: JsonSchema): string | undefined {
  // "Go to page": a page wins over a profile, so say what each picker does.
  if (p['x-widget'] === 'page-picker') return 'Switches to its profile too. Wins over Profile.';
  if (p['x-widget'] === 'profile-picker') {
    return 'Only when no page is picked: shows the page this phone last had open there.';
  }
  if (p.format === 'uri') return 'A full web address, like https://example.com';
  if (
    (p.type === 'integer' || p.type === 'number') &&
    p.minimum !== undefined &&
    p.maximum !== undefined
  ) {
    return `From ${p.minimum} to ${p.maximum}`;
  }
  return undefined;
}

const SEGMENTED_MAX = 4;

function EnumField(props: {
  id: string;
  p: JsonSchema;
  value: unknown;
  required: boolean;
  invalid: boolean;
  /** Values the PC can't do. They are left out, except for the one that is set. */
  unavailable?: Record<string, string>;
  onChange: (v: unknown) => void;
}) {
  const { p, value } = props;
  const cannot = (o: unknown) => Object.hasOwn(props.unavailable ?? {}, String(o));
  const options = (p.enum ?? []).filter((o) => o === value || !cannot(o));
  const name = (o: unknown) => (cannot(o) ? `${humanize(o)} (not available)` : humanize(o));
  // Optional, no default: offer "None" so the field can be cleared again.
  const clearable = !props.required && p.default === undefined;
  const segmented = options.length <= SEGMENTED_MAX && options.every((o) => name(o).length <= 14);
  if (segmented) {
    const all = clearable ? [undefined, ...options] : options;
    return (
      <div className="flex flex-wrap gap-2" role="radiogroup">
        {all.map((o) => {
          const on = value === o;
          return (
            <button
              key={String(o)}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => props.onChange(o)}
              className={`min-h-12 flex-1 rounded-xl px-3 py-2 font-medium ${
                on ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-200'
              }`}
            >
              {o === undefined ? 'None' : name(o)}
            </button>
          );
        })}
      </div>
    );
  }
  const index = options.findIndex((o) => o === value);
  return (
    <select
      id={props.id}
      className={inputCls}
      aria-invalid={props.invalid}
      value={index < 0 ? '' : String(index)}
      onChange={(e) =>
        props.onChange(e.target.value === '' ? undefined : options[Number(e.target.value)])
      }
    >
      {(index < 0 || clearable) && <option value="">{clearable ? 'None' : 'Choose…'}</option>}
      {options.map((o, i) => (
        <option key={String(o)} value={String(i)}>
          {name(o)}
        </option>
      ))}
    </select>
  );
}

function Field(props: {
  entry: CatalogEntry;
  name: string;
  p: JsonSchema;
  required: boolean;
  value: unknown;
  errors: FieldErrors;
  path: string;
  onChange: (v: unknown) => void;
}) {
  const id = useId();
  const { entry, name, p, value, required, errors, path } = props;
  const error = errors[path];
  const label = p.description || humanize(name);
  const widget = p['x-widget'];
  const shell = { id, label, required, error, hint: hintFor(p) };

  if (widget === 'sequence') {
    return (
      <FieldShell {...shell} group>
        <SequenceField
          value={Array.isArray(value) ? value : []}
          onChange={props.onChange}
          errors={errors}
          path={path}
        />
      </FieldShell>
    );
  }
  if (widget === 'key-combo') {
    return (
      <FieldShell {...shell} group>
        <KeyComboField value={typeof value === 'string' ? value : ''} onChange={props.onChange} />
      </FieldShell>
    );
  }
  if (widget === 'page-picker' || widget === 'profile-picker') {
    return (
      <FieldShell {...shell}>
        <PageField
          id={id}
          kind={widget === 'page-picker' ? 'page' : 'profile'}
          value={typeof value === 'string' ? value : ''}
          invalid={!!error}
          onChange={props.onChange}
        />
      </FieldShell>
    );
  }
  if (widget === 'folder') {
    return (
      <FieldShell {...shell}>
        <FolderField
          id={id}
          connector={entry.id}
          field={name}
          value={typeof value === 'string' ? value : ''}
          invalid={!!error}
          required={required}
          onChange={props.onChange}
        />
      </FieldShell>
    );
  }
  if (widget === 'app-picker' || widget === 'script-picker' || entry.optionFields.includes(name)) {
    return (
      <FieldShell {...shell} group>
        <OptionsField
          key={`${entry.id}:${name}`}
          connector={entry.id}
          field={name}
          widget={widget}
          value={typeof value === 'string' ? value : ''}
          required={required}
          onChange={props.onChange}
        />
      </FieldShell>
    );
  }
  if (p.enum) {
    return (
      <FieldShell {...shell} group={(p.enum.length ?? 0) <= SEGMENTED_MAX}>
        <EnumField
          id={id}
          p={p}
          value={value}
          required={required}
          invalid={!!error}
          unavailable={entry.unavailableChoices?.[name]}
          onChange={props.onChange}
        />
      </FieldShell>
    );
  }
  if (p.type === 'boolean') {
    return (
      <div className="flex items-center justify-between gap-4">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        <Switch id={id} label={label} checked={value === true} onChange={props.onChange} />
      </div>
    );
  }
  if (p.type === 'integer' || p.type === 'number') {
    return (
      <FieldShell {...shell}>
        <input
          id={id}
          type="number"
          inputMode={p.type === 'integer' ? 'numeric' : 'decimal'}
          className={inputCls}
          aria-invalid={!!error}
          min={p.minimum}
          max={p.maximum}
          step={p.type === 'integer' ? 1 : 'any'}
          value={typeof value === 'number' ? value : ''}
          onChange={(e) =>
            props.onChange(e.target.value === '' ? undefined : Number(e.target.value))
          }
        />
      </FieldShell>
    );
  }
  // string (and anything else): a text box; long texts get a multi-line box.
  const long = (p.maxLength ?? 0) >= 1000;
  const common = {
    id,
    className: inputCls,
    'aria-invalid': !!error,
    maxLength: p.maxLength,
    value: typeof value === 'string' ? value : '',
    placeholder: p.format === 'uri' ? 'https://' : undefined,
    onChange: (e: { target: { value: string } }) => {
      const v = e.target.value;
      // An empty optional field is left out (so its default or "ask on the phone" applies).
      props.onChange(v === '' && !required ? undefined : v);
    },
  };
  return (
    <FieldShell {...shell}>
      {long ? (
        <textarea rows={3} {...common} />
      ) : (
        <input type={p.format === 'uri' ? 'url' : 'text'} autoCapitalize="off" {...common} />
      )}
    </FieldShell>
  );
}

/**
 * A form generated from a connector's `paramsSchema`: one field per property, chosen by
 * type, `enum` and the `x-widget` hint. Every change calls `onChange` with the new params.
 * `errors` uses full paths; `prefix` is this form's path inside a bigger one (sequence steps).
 */
export function SchemaForm(props: {
  entry: CatalogEntry;
  value: Params;
  onChange: (next: Params) => void;
  errors: FieldErrors;
  prefix?: string;
}) {
  const { entry, value, errors, prefix = '' } = props;
  const schema = schemaOf(entry);
  const props_ = Object.entries(schema.properties ?? {});
  const set = (k: string, v: unknown) => {
    const next = { ...value };
    if (v === undefined) delete next[k];
    else next[k] = v;
    props.onChange(next);
  };
  const rootError = errors[prefix.replace(/\.$/, '')];

  if (props_.length === 0) {
    return <p className="text-sm text-slate-400">Nothing to set up: this action just runs.</p>;
  }
  return (
    <div className="flex flex-col gap-5" data-testid={`form-${entry.id}`}>
      {props_.map(([name, p]) => (
        <Field
          key={name}
          entry={entry}
          name={name}
          p={p}
          required={schema.required?.includes(name) ?? false}
          value={value[name]}
          errors={errors}
          path={`${prefix}${name}`}
          onChange={(v) => set(name, v)}
        />
      ))}
      {rootError && (
        <p role="alert" className="text-sm text-rose-300">
          {rootError}
        </p>
      )}
    </div>
  );
}
