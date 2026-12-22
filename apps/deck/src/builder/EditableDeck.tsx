import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Page } from '@controllerdeck/protocol';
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
import { activePages, navStore, shownPage, useNav, viewedProfile } from '../state/nav';
import { TileInspector } from './TileInspector';
import { invalidTiles, serverTileError } from './validate';
import { addTile, removeTile, replacePage, type Cell } from './layout';
import { useLongPress } from './useLongPress';
import { addableTypes, enabledTypes } from '../tiles/registry';

type SheetState =
  | { kind: 'add'; at: Cell }
  | { kind: 'tile'; id: string }
  | { kind: 'page' }
  | { kind: 'pages' }
  | { kind: 'rules'; focusRule?: number }
  | null;

/** Ask the editor to open the Rules sheet (e.g. Settings → "Add rule for this window"). */
export interface RulesRequest {
  /** The rule to scroll to and focus (the one just added). */
  focusRule?: number;
}

/** Edit-mode screen: the grid editor over the draft's page, plus sheets and the Save bar. */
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
  const showPage = (profileId: string, pageId: string) =>
    navStore.getState().setPage(profileId, pageId);
  // Tiles whose action settings are invalid block Save (only known once the catalog is in).
  const invalid = useMemo(
    () => (connectors ? invalidTiles(draft, byId) : new Map<string, string>()),
    [draft, connectors, byId],
  );
  const server = serverTileError(saveError);
  const enabled = useMemo(() => enabledTypes(draft), [draft]);
  if (!draft || !page || !profile) return null;
  const marked = new Set(invalid.keys());
  if (server) marked.add(server.tileId);
  const selected = sheet?.kind === 'tile' ? page.tiles.find((t) => t.id === sheet.id) : undefined;

  const apply = (next: Page | null) => {
    if (next) setDraft(replacePage(draft, page.id, next));
    else setNotice('That cell is taken.');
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
            className={`h-full lg:overflow-hidden lg:rounded-[2rem] lg:border-4 lg:border-slate-700 ${
              page.grid.cols > page.grid.rows
                ? 'lg:aspect-[19.5/9] lg:h-auto lg:max-h-full lg:w-full'
                : 'lg:aspect-[9/19.5] lg:max-w-full'
            }`}
          >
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
              enabled={enabled}
            />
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
            page={page}
            onPage={(p) => setDraft(replacePage(draft, page.id, p))}
            onDelete={() => apply(removeTile(page, selected.id))}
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
        labelOf={(id) => page.tiles.find((t) => t.id === id)?.label || 'A button'}
      />
      {sheet?.kind === 'add' && (
        <AddTileSheet
          at={sheet.at}
          page={page}
          types={addableTypes(enabled, pcTileTypes)}
          onAdd={(t) => apply(addTile(page, t))}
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
        <PageSettingsSheet page={page} onApply={apply} onClose={() => setSheet(null)} />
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
