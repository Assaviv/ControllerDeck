import { LayoutGrid } from 'lucide-react';
import type { Profile } from '@controllerdeck/protocol';

/**
 * PC edit layout (≥1024px, 03/07): the shown profile's pages down the left. Hidden below
 * that width, where the edit bar's arrows and the Pages sheet do the same job.
 */
export function PageRail(props: {
  profile: Profile;
  currentPageId: string;
  onShowPage: (pageId: string) => void;
  /** Opens the Pages and profiles sheet (add, reorder, delete, profiles). */
  onManage: () => void;
}) {
  return (
    <nav
      aria-label="Pages"
      className="hidden w-60 shrink-0 flex-col gap-1 overflow-y-auto border-r border-slate-800 bg-slate-900 p-3 lg:flex"
    >
      <h2 className="truncate px-2 pb-1 text-sm font-semibold tracking-wide text-slate-400 uppercase">
        {props.profile.name}
      </h2>
      {props.profile.pages.map((p, i) => (
        <button
          key={p.id}
          aria-current={p.id === props.currentPageId ? 'page' : undefined}
          className={`flex items-center gap-2 rounded-xl px-3 py-2 text-left ${
            p.id === props.currentPageId ? 'bg-sky-600 font-medium' : 'hover:bg-slate-800'
          }`}
          onClick={() => props.onShowPage(p.id)}
        >
          <span className="w-5 text-sm text-slate-400 tabular-nums">{i + 1}</span>
          <span className="min-w-0 flex-1 truncate">{p.name}</span>
          <span className="text-xs text-slate-400">
            {p.grid.cols}×{p.grid.rows}
          </span>
        </button>
      ))}
      <button
        className="mt-2 flex items-center gap-2 rounded-xl bg-slate-800 px-3 py-2"
        onClick={props.onManage}
      >
        <LayoutGrid className="h-4 w-4" /> Pages and profiles…
      </button>
    </nav>
  );
}
