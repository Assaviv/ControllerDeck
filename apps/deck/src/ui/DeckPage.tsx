import type { ComponentProps } from 'react';
import { folderPage } from '@controllerdeck/protocol';
import { navStore, openFolders, useNav } from '../state/nav';
import { FolderBar } from './FolderBar';
import { Grid } from './Grid';
import { useTurnedPage } from './turn';

/**
 * One deck page in play mode: its grid, or the grid of the folder open on it. The folder takes
 * the page's place (instead of lying on top), so tiles behind it can't be tapped and don't
 * keep the PC busy, and page swipes work as on any page. Shown turned when the phone is held the
 * other way (turn.ts).
 */
export function DeckPage(props: Omit<ComponentProps<typeof Grid>, 'onOpenFolder'>) {
  const { page, status, onReorder, ...grid } = props;
  const folders = useNav((s) => s.folders);
  const trail = openFolders(page, folders);
  const last = trail.at(-1);
  const inner = last && folderPage(last);
  const shown = inner ?? page;
  const { view = shown, back, turn } = useTurnedPage(shown);
  return (
    <div className="flex h-full flex-col">
      {inner && (
        <FolderBar page={page} trail={trail}>
          {status?.({ width: 112, flexShrink: 0 })}
        </FolderBar>
      )}
      <div className="min-h-0 flex-1">
        <Grid
          key={`${shown.id} ${turn}`}
          page={view}
          // In a folder the status cell sits in the bar: the grid is the saved one, cell for cell.
          status={inner ? undefined : status}
          onReorder={onReorder && ((p) => onReorder(back(p)))}
          onOpenFolder={(id) => navStore.getState().setFolders([...trail.map((t) => t.id), id])}
          {...grid}
        />
      </div>
    </div>
  );
}
