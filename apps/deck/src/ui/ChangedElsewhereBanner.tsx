import { useConfig } from '../state/config';

/** Shown while editing when the config changed on the PC or another device. */
export function ChangedElsewhereBanner() {
  const show = useConfig((s) => s.changedElsewhere);
  const reload = useConfig((s) => s.reload);
  if (!show) return null;
  return (
    <div className="mx-3 mt-2 flex items-center justify-between gap-3 rounded-xl bg-amber-500/20 px-4 py-2 text-sm text-amber-200">
      <span>The config changed elsewhere.</span>
      <button className="font-semibold underline" onClick={reload}>
        Reload
      </button>
    </div>
  );
}
