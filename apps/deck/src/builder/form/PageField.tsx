import { useConfig } from '../../state/config';
import { inputCls } from './ui';

/**
 * Picks a page (grouped by profile) or a profile for `flow.page`, from the deck's own copy
 * of the config (the draft while editing). "None" clears the field.
 */
export function PageField(props: {
  id: string;
  kind: 'page' | 'profile';
  value: string;
  invalid: boolean;
  onChange: (v: string | undefined) => void;
}) {
  const config = useConfig((s) => s.draft ?? s.config);
  const profiles = config?.profiles ?? [];
  const known =
    props.kind === 'page'
      ? profiles.some((p) => p.pages.some((g) => g.id === props.value))
      : profiles.some((p) => p.id === props.value);
  return (
    <select
      id={props.id}
      aria-invalid={props.invalid || undefined}
      className={inputCls}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value || undefined)}
    >
      <option value="">None</option>
      {props.value && !known && <option value={props.value}>(deleted {props.kind})</option>}
      {props.kind === 'profile'
        ? profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))
        : profiles.map((p) => (
            <optgroup key={p.id} label={p.name}>
              {p.pages.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </optgroup>
          ))}
    </select>
  );
}
