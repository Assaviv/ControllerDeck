import { shortAppName, useFocus } from '../state/focus';
import { useConfig } from '../state/config';

/** Small popup at the top with the full details of the window that just got focus. */
export function FocusPopup() {
  const w = useFocus((s) => s.popup);
  const editing = useConfig((s) => s.draft !== null);
  if (!w || editing) return null;
  const ids = [w.appId, w.wmClass && w.wmClass !== w.appId ? w.wmClass : null].filter(Boolean);
  return (
    <div
      role="status"
      data-testid="focus-popup"
      className="deck-popup pointer-events-none fixed inset-x-0 top-3 z-20 mx-auto w-[min(92vw,28rem)] rounded-2xl bg-slate-900/95 px-4 py-3 text-sm shadow-2xl ring-1 ring-white/15"
    >
      <div className="truncate font-semibold text-white">{shortAppName(w)}</div>
      {w.title && <div className="line-clamp-2 break-words text-slate-300">{w.title}</div>}
      <div className="mt-1 truncate text-xs text-slate-500">
        {ids.join(' · ')}
        {w.workspace >= 0 ? ` · workspace ${w.workspace + 1}` : ' · all workspaces'}
      </div>
    </div>
  );
}
