import { useMemo, useState, type ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import type { Page } from '@controllerdeck/protocol';
import * as haptics from '../device/haptics';
import { useConfig } from '../state/config';
import { useCatalog } from '../state/catalog';
import { AddTileSheet } from './AddTileSheet';
import { EditBar } from './EditBar';
import { GridEditor } from './GridEditor';
import { PageSettingsSheet } from './PageSettingsSheet';
import { TileInspector } from './TileInspector';
import { invalidTiles, serverTileError } from './validate';
import { addTile, currentPage, removeTile, replacePage, type Cell } from './layout';
import { useLongPress } from './useLongPress';

type SheetState =
  { kind: 'add'; at: Cell } | { kind: 'tile'; id: string } | { kind: 'page' } | null;

/** Edit-mode screen: the grid editor over the draft's page, plus sheets and the Save bar. */
function Editor() {
  const draft = useConfig((s) => s.draft);
  const setDraft = useConfig((s) => s.setDraft);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const saveError = useConfig((s) => s.saveError);
  const connectors = useCatalog((s) => s.connectors);
  const byId = useCatalog((s) => s.byId);
  const page = currentPage(draft);
  // Tiles whose action settings are invalid block Save (only known once the catalog is in).
  const invalid = useMemo(
    () => (connectors ? invalidTiles(draft, byId) : new Map<string, string>()),
    [draft, connectors, byId],
  );
  const server = serverTileError(saveError);
  if (!draft || !page) return null;
  const marked = new Set(invalid.keys());
  if (server) marked.add(server.tileId);
  const selected = sheet?.kind === 'tile' ? page.tiles.find((t) => t.id === sheet.id) : undefined;

  const apply = (next: Page | null) => {
    if (next) setDraft(replacePage(draft, page.id, next));
    else setNotice('That cell is taken.');
    setSheet(null);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1">
          <GridEditor
            page={page}
            onChange={(p) => {
              setNotice(null);
              // The inspector stays open on its tile (and disappears if it was trashed).
              setDraft(replacePage(draft, page.id, p));
            }}
            onAdd={(at) => setSheet({ kind: 'add', at })}
            onTileMenu={(tile) => setSheet({ kind: 'tile', id: tile.id })}
            selectedId={selected?.id ?? null}
            invalidIds={marked}
          />
        </div>
        {selected && (
          <TileInspector
            key={selected.id}
            tile={selected}
            page={page}
            onPage={(p) => setDraft(replacePage(draft, page.id, p))}
            onDelete={() => apply(removeTile(page, selected.id))}
            onClose={() => setSheet(null)}
            serverError={server?.tileId === selected.id ? server.message : undefined}
          />
        )}
      </div>
      <EditBar
        onPageSettings={() => setSheet({ kind: 'page' })}
        notice={notice}
        invalid={invalid}
        labelOf={(id) => page.tiles.find((t) => t.id === id)?.label || 'A button'}
      />
      {sheet?.kind === 'add' && (
        <AddTileSheet
          at={sheet.at}
          onAdd={(t) => apply(addTile(page, t))}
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
