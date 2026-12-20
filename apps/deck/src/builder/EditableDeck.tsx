import { useState, type ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import type { Page, Tile } from '@controllerdeck/protocol';
import * as haptics from '../device/haptics';
import { useConfig } from '../state/config';
import { AddTileSheet } from './AddTileSheet';
import { EditBar } from './EditBar';
import { GridEditor } from './GridEditor';
import { PageSettingsSheet } from './PageSettingsSheet';
import { TileMenu } from './TileMenu';
import { addTile, currentPage, removeTile, replacePage, type Cell } from './layout';
import { useLongPress } from './useLongPress';

type SheetState =
  { kind: 'add'; at: Cell } | { kind: 'tile'; tile: Tile } | { kind: 'page' } | null;

/** Edit-mode screen: the grid editor over the draft's page, plus sheets and the Save bar. */
function Editor() {
  const draft = useConfig((s) => s.draft);
  const setDraft = useConfig((s) => s.setDraft);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const page = currentPage(draft);
  if (!draft || !page) return null;

  const apply = (next: Page | null) => {
    if (next) setDraft(replacePage(draft, page.id, next));
    else setNotice('That cell is taken.');
    setSheet(null);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <GridEditor
          page={page}
          onChange={(p) => {
            setNotice(null);
            apply(p);
          }}
          onAdd={(at) => setSheet({ kind: 'add', at })}
          onTileMenu={(tile) => setSheet({ kind: 'tile', tile })}
        />
      </div>
      <EditBar onPageSettings={() => setSheet({ kind: 'page' })} notice={notice} />
      {sheet?.kind === 'add' && (
        <AddTileSheet
          at={sheet.at}
          onAdd={(t) => apply(addTile(page, t))}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'tile' && (
        <TileMenu
          tile={sheet.tile}
          onDelete={() => apply(removeTile(page, sheet.tile.id))}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'page' && (
        <PageSettingsSheet page={page} onApply={apply} onClose={() => setSheet(null)} />
      )}
    </div>
  );
}

/**
 * The deck area. Play mode shows `children` (the play grid); a 600ms long-press on the empty
 * background enters edit mode when `canEdit`. Edit mode shows the editor over the draft.
 */
export function EditableDeck(props: { canEdit: boolean; children: ReactNode }) {
  const editing = useConfig((s) => s.draft !== null);
  const edit = useConfig((s) => s.edit);
  const longPress = useLongPress(() => {
    if (!props.canEdit) return;
    haptics.tap();
    edit();
  });

  if (editing) return <Editor />;
  return (
    <div className="h-full select-none [-webkit-touch-callout:none]" {...longPress}>
      {props.children}
    </div>
  );
}

/** Header "Edit" button for wide screens (on the phone: long-press or the settings pencil). */
export function EditButton(props: { canEdit: boolean }) {
  const editing = useConfig((s) => s.draft !== null);
  const edit = useConfig((s) => s.edit);
  if (editing) return null;
  return (
    <button
      className="hidden items-center gap-2 rounded-lg px-3 py-2 disabled:opacity-40 md:flex"
      disabled={!props.canEdit}
      onClick={edit}
    >
      <Pencil className="h-5 w-5" /> Edit
    </button>
  );
}
