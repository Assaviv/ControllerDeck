import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pencil, Ruler } from 'lucide-react';
import {
  MAX_FOLDER_DEPTH,
  allTiles,
  folderPage,
  tilesOnPage,
  type Page,
} from '@controllerdeck/protocol';
import * as haptics from '../device/haptics';
import { useConfig } from '../state/config';
import { useCatalog } from '../state/catalog';
import { AddTileSheet } from './AddTileSheet';
import { EditBar } from './EditBar';
import { GridEditor } from './GridEditor';
import { PageSettingsSheet } from './PageSettingsSheet';
import { PagesSheet } from './PagesSheet';
import { PageRail } from './PageRail';
import { RulesSheet } from './RulesSheet';
import {
  activePages,
  folderName,
  navStore,
  openFolders,
  shownPage,
  useNav,
  viewedProfile,
} from '../state/nav';
import { FolderBar } from '../ui/FolderBar';
import { useTurnedPage } from '../ui/turn';
import { TileInspector } from './TileInspector';
import { invalidTiles, serverTileError } from './validate';
import { addTile, removeTile, replacePage, type Cell } from './layout';
import { useLongPress } from './useLongPress';
import { addableTypes, enabledTypes } from '../tiles/registry';

type SheetState =
  // `on`: the grid it is for. Android's Back can leave the folder while the sheet is open.
  | { kind: 'add'; at: Cell; on: string }
  | { kind: 'tile'; id: string }
  | { kind: 'page' }
  | { kind: 'folder-size'; on: string }
  | { kind: 'pages' }
  | { kind: 'rules'; focusRule?: number }
  | null;

/** Ask the editor to open the Rules sheet (e.g. Settings → "Add rule for this window"). */
export interface RulesRequest {
  /** The rule to scroll to and focus (the one just added). */
  focusRule?: number;
}

/**
 * Edit-mode screen: the grid editor over the draft's page or the folder open on it, plus sheets
 * and the Save bar.
 */
function Editor(props: { openRules?: RulesRequest | null; onRulesOpened?: () => void }) {
  const draft = useConfig((s) => s.draft);
  const setDraft = useConfig((s) => s.setDraft);
  const [sheet, setSheet] = useState<SheetState>(null);
  const { openRules, onRulesOpened } = props;
  // A new request opens the sheet (state adjusted while rendering, React's pattern for
  // "props changed"); the parent is told afterwards so it can drop the request.
  const [seen, setSeen] = useState<RulesRequest | null>(null);
  if (openRules && openRules !== seen) {
    setSeen(openRules);
    setSheet({ kind: 'rules', focusRule: openRules.focusRule });
  }
  useEffect(() => {
    if (openRules) onRulesOpened?.();
  }, [openRules, onRulesOpened]);
  const [notice, setNotice] = useState<string | null>(null);
  const saveError = useConfig((s) => s.saveError);
  const connectors = useCatalog((s) => s.connectors);
  const byId = useCatalog((s) => s.byId);
  const pcTileTypes = useCatalog((s) => s.tileTypes);
  const navProfileId = useNav((s) => s.profileId);
  const pageByProfile = useNav((s) => s.pageByProfile);
  // The editor edits what this phone shows: its own profile and page.
  const nav = { profileId: navProfileId, pageByProfile };
  const profile = viewedProfile(draft, nav);
  const page = shownPage(draft, nav);
  const pages = activePages(draft, nav);
  const folders = useNav((s) => s.folders);
  const trail = openFolders(page, folders);
  const openIds = trail.map((t) => t.id);
  const { setFolders } = navStore.getState();
  const showPage = (profileId: string, pageId: string) =>
    navStore.getState().setPage(profileId, pageId);
  // Tiles whose action settings are invalid block Save (only known once the catalog is in).
  const invalid = useMemo(
    () => (connectors ? invalidTiles(draft, byId) : new Map<string, string>()),
    [draft, connectors, byId],
  );
  const server = serverTileError(saveError);
  const enabled = useMemo(() => enabledTypes(draft), [draft]);
  /** The grid being edited: the page's, or that of the innermost open folder. */
  const folder = trail.at(-1);
  const saved = (folder && folderPage(folder)) ?? page;
  // Edited as this phone shows it; everything but the size sheets works on the turned view.
  const { view: grid, back, turn } = useTurnedPage(saved);
  if (!draft || !page || !profile || !saved || !grid) return null;
  const marked = new Set(invalid.keys());
  if (server) marked.add(server.tileId);
  // A folder shows the mark of a tile inside it, so the way to the problem is visible.
  for (const t of grid.tiles) {
    const inner = folderPage(t);
    if (inner && [...tilesOnPage(inner)].some((n) => marked.has(n.id))) marked.add(t.id);
  }
  const selected = sheet?.kind === 'tile' ? grid.tiles.find((t) => t.id === sheet.id) : undefined;

  /** Deleting a folder takes its tiles along: say so (Discard brings them back). */
  const noteDeleted = (next: Page) => {
    const gone = grid.tiles.find((t) => !next.tiles.some((n) => n.id === t.id));
    const inner = gone && folderPage(gone);
    const n = inner ? [...tilesOnPage(inner)].length : 0;
    setNotice(
      gone && n > 0
        ? `“${folderName(gone)}” was deleted with ${n} ${n === 1 ? 'tile' : 'tiles'} in it. Discard undoes it.`
        : null,
    );
  };
  const setGrid = (next: Page) => setDraft(replacePage(draft, saved.id, back(next)));
  const added = (next: Page | null) => {
    if (next) setGrid(next);
    else setNotice('That cell is taken.');
    setSheet(null);
  };
  const resized = (next: Page) => {
    setDraft(replacePage(draft, next.id, next));
    setSheet(null);
  };

  return (
    // Landscape phone: the edit bar becomes a rail on the left, the inspector a side panel.
    // PC (lg, ≥1024px): page list | the grid in a phone-shaped frame | inspector.
    <div className="relative flex h-full flex-col land:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1">
        <PageRail
          profile={profile}
          currentPageId={page.id}
          onShowPage={(id) => {
            setSheet(null);
            showPage(profile.id, id);
          }}
          onManage={() => setSheet({ kind: 'pages' })}
        />
        <div className="min-h-0 min-w-0 flex-1 lg:flex lg:items-center lg:justify-center lg:p-6">
          <div
            data-testid="grid-frame"
            className={`flex h-full flex-col lg:overflow-hidden lg:rounded-[2rem] lg:border-4 lg:border-slate-700 ${
              grid.grid.cols > grid.grid.rows
                ? 'lg:aspect-[19.5/9] lg:h-auto lg:max-h-full lg:w-full'
                : 'lg:aspect-[9/19.5] lg:max-w-full'
            }`}
          >
            {folder && (
              <FolderBar page={page} trail={trail}>
                <button
                  type="button"
                  aria-label="Folder size"
                  className="rounded-2xl bg-slate-800 px-4"
                  onClick={() => setSheet({ kind: 'folder-size', on: grid.id })}
                >
                  <Ruler className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  aria-label="Edit this folder's tile"
                  className="rounded-2xl bg-slate-800 px-4"
                  onClick={() => {
                    // Its tile is on the grid one level up.
                    setFolders(openIds.slice(0, -1));
                    setSheet({ kind: 'tile', id: folder.id });
                  }}
                >
                  <Pencil className="h-5 w-5" />
                </button>
              </FolderBar>
            )}
            <div className="min-h-0 flex-1">
              <GridEditor
                key={`${grid.id} ${turn}`}
                page={grid}
                onChange={(p) => {
                  noteDeleted(p);
                  // The inspector stays open on its tile (and disappears if it was trashed).
                  setGrid(p);
                }}
                onAdd={(at) => setSheet({ kind: 'add', at, on: grid.id })}
                // Tapping a folder goes inside; holding it (or the pencil inside) edits the tile.
                onTileMenu={(tile, held) => {
                  if (held || !folderPage(tile)) return setSheet({ kind: 'tile', id: tile.id });
                  setSheet(null);
                  setFolders([...openIds, tile.id]);
                }}
                selectedId={selected?.id ?? null}
                invalidIds={marked}
                enabled={enabled}
              />
            </div>
          </div>
        </div>
        {!selected && (
          <aside className="hidden w-[420px] shrink-0 items-center justify-center border-l border-slate-800 p-6 text-center text-slate-500 lg:flex">
            Click a button to edit it, or an empty cell to add one.
          </aside>
        )}
        {selected && (
          <TileInspector
            key={selected.id}
            tile={selected}
            page={grid}
            onPage={setGrid}
            onDelete={() => {
              const next = removeTile(grid, selected.id);
              noteDeleted(next);
              setGrid(next);
              setSheet(null);
            }}
            onClose={() => setSheet(null)}
            serverError={server?.tileId === selected.id ? server.message : undefined}
            enabled={enabled.has(selected.type)}
          />
        )}
      </div>
      <EditBar
        onPageSettings={() => setSheet({ kind: 'pages' })}
        pageName={page.name}
        pageNum={pages.indexOf(page) + 1}
        pageCount={pages.length}
        onPageStep={(d) => {
          const next = pages[pages.indexOf(page) + d];
          if (next) {
            setSheet(null);
            showPage(profile.id, next.id);
          }
        }}
        notice={notice}
        invalid={invalid}
        labelOf={(id) => [...allTiles(draft)].find((t) => t.id === id)?.label || 'A button'}
      />
      {sheet?.kind === 'add' && sheet.on === grid.id && (
        <AddTileSheet
          at={sheet.at}
          page={grid}
          types={addableTypes(enabled, pcTileTypes).filter(
            (d) => d.type !== 'folder' || trail.length < MAX_FOLDER_DEPTH,
          )}
          onAdd={(t) => added(addTile(grid, t))}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'pages' && (
        <PagesSheet
          draft={draft}
          onDraft={setDraft}
          profileId={profile.id}
          currentPageId={page.id}
          onShowPage={showPage}
          onShowProfile={(id) => navStore.getState().setProfile(id)}
          onPageSettings={() => setSheet({ kind: 'page' })}
          onRules={() => setSheet({ kind: 'rules' })}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'rules' && (
        <RulesSheet
          draft={draft}
          onDraft={setDraft}
          currentPageId={page.id}
          onClose={() => setSheet(null)}
          focusRule={sheet.focusRule}
        />
      )}
      {sheet?.kind === 'page' && (
        <PageSettingsSheet page={page} onApply={resized} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'folder-size' && sheet.on === grid.id && (
        <PageSettingsSheet folder page={saved} onApply={resized} onClose={() => setSheet(null)} />
      )}
    </div>
  );
}

/**
 * The deck area. Play mode shows `children` (the play grid); a 600ms long-press on the empty
 * background enters edit mode when `canEdit`. Edit mode shows the editor over the draft.
 */
export function EditableDeck(props: {
  canEdit: boolean;
  children: ReactNode;
  /** Open the Rules sheet once in edit mode; `onRulesOpened` then clears the request. */
  openRules?: RulesRequest | null;
  onRulesOpened?: () => void;
}) {
  const editing = useConfig((s) => s.draft !== null);
  const edit = useConfig((s) => s.edit);
  const longPress = useLongPress(() => {
    if (!props.canEdit) return;
    haptics.tap();
    edit();
  });

  if (editing) return <Editor openRules={props.openRules} onRulesOpened={props.onRulesOpened} />;
  return (
    <div className="h-full select-none [-webkit-touch-callout:none]" {...longPress}>
      {props.children}
    </div>
  );
}
