import type { ReactNode } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import type { Page, Tile } from '@controllerdeck/protocol';
import { folderName, navStore } from '../state/nav';

/**
 * The row above an open folder's grid: back at the top left, then the way here. A row of its
 * own rather than a cell, so no cell of the folder is taken and its layout is exactly the
 * saved one. The deck and edit mode use the same bar, so the grids match too.
 */
export function FolderBar(props: {
  page: Page;
  /** The open folder tiles, outermost first. */
  trail: readonly Tile[];
  /** Right side: the status cell on the deck, folder settings in edit mode. */
  children?: ReactNode;
}) {
  const { page, trail } = props;
  const goTo = (level: number) =>
    navStore.getState().setFolders(trail.slice(0, level).map((t) => t.id));
  const names = [page.name, ...trail.map(folderName)];
  return (
    <nav aria-label="Folder" className="flex h-17 shrink-0 items-stretch gap-2 px-3 pt-3">
      <button
        type="button"
        aria-label="Back"
        className="flex w-16 shrink-0 items-center justify-center rounded-2xl bg-slate-800 active:brightness-125"
        onClick={() => goTo(trail.length - 1)}
      >
        <ArrowLeft className="h-6 w-6" />
      </button>
      <ol className="flex min-w-0 flex-1 items-center">
        {names.map((name, level) => {
          const here = level === trail.length;
          return (
            // The open folder's own name is the last to be cut off.
            <li key={level} className={`flex min-w-0 items-center ${here ? '' : 'shrink-10'}`}>
              {level > 0 && (
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-slate-500" />
              )}
              {here ? (
                <span aria-current="location" className="truncate px-1 font-semibold">
                  {name}
                </span>
              ) : (
                <button
                  type="button"
                  className="min-w-0 truncate px-1 py-3 text-slate-400"
                  onClick={() => goTo(level)}
                >
                  {name}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {props.children}
    </nav>
  );
}
