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
    <div className="border-t border-slate-800 bg-slate-900 px-3 pt-2 pb-3 land:order-first land:flex land:w-28 land:shrink-0 land:flex-col land:border-t-0 land:border-r land:p-2">
      {message && (
        <p
          role="alert"
          className="mb-2 text-sm text-rose-300 land:absolute land:top-2 land:right-3 land:left-31 land:z-20 land:rounded-xl land:bg-slate-900/95 land:p-2 land:shadow-xl"
        >
          {message}
        </p>
      )}
      <div className="flex items-center gap-2 land:h-full land:flex-col land:items-stretch">
        <button
          className="flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-3 land:flex-col land:gap-1 land:px-2 land:text-sm"
          onClick={props.onPageSettings}
        >
          <LayoutGrid className="h-5 w-5" /> Page
        </button>
        <span className="flex-1" />
        <button className="rounded-xl bg-slate-800 px-4 py-3 land:px-2" onClick={discard}>
          {dirty ? 'Discard' : 'Done'}
        </button>
        <button
          className="rounded-xl bg-sky-600 px-5 py-3 font-medium disabled:opacity-40 land:px-2 land:py-4"
          disabled={!dirty || saving || conflict || blocked}
          onClick={save}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
