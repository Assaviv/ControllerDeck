import { LayoutGrid } from 'lucide-react';
import { useConfig } from '../state/config';

/** Bottom bar in edit mode: page settings, Discard, Save, and why a save failed. */
export function EditBar(props: {
  onPageSettings: () => void;
  notice: string | null;
  /** Tiles with invalid settings (tile id → first problem). Save stays off while any. */
  invalid?: ReadonlyMap<string, string>;
  labelOf?: (tileId: string) => string;
}) {
  const draft = useConfig((s) => s.draft);
  const config = useConfig((s) => s.config);
  const saving = useConfig((s) => s.savingRev !== null);
  const saveError = useConfig((s) => s.saveError);
  const conflict = useConfig((s) => s.changedElsewhere);
  const save = useConfig((s) => s.save);
  const discard = useConfig((s) => s.discard);

  const dirty = JSON.stringify(draft) !== JSON.stringify(config);
  const firstInvalid = props.invalid?.entries().next().value;
  const blocked = !!firstInvalid;
  const message = conflict
    ? 'The config changed elsewhere. Reload to continue (your changes are dropped).'
    : saveError
      ? `Not saved: ${saveError}`
      : firstInvalid
        ? `“${props.labelOf?.(firstInvalid[0]) ?? 'A button'}” needs fixing before saving: ${firstInvalid[1]}`
        : props.notice;

  return (
    <div className="border-t border-slate-800 bg-slate-900 px-3 pt-2 pb-3">
      {message && (
        <p role="alert" className="mb-2 text-sm text-rose-300">
          {message}
        </p>
      )}
      <div className="flex items-center gap-2">
        <button
          className="flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-3"
          onClick={props.onPageSettings}
        >
          <LayoutGrid className="h-5 w-5" /> Page
        </button>
        <span className="flex-1" />
        <button className="rounded-xl bg-slate-800 px-4 py-3" onClick={discard}>
          {dirty ? 'Discard' : 'Done'}
        </button>
        <button
          className="rounded-xl bg-sky-600 px-5 py-3 font-medium disabled:opacity-40"
          disabled={!dirty || saving || conflict || blocked}
          onClick={save}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
