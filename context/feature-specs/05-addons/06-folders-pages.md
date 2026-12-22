# 06 – Folders + page-switch tiles

## Goal
Tiles that open a sub-grid (a folder), and tiles that jump to a page or profile.

## Implementation
1. Config: a folder tile has `props.page: Page` (a nested grid, max depth 3). The deck shows the folder as a page overlay with a "back" tile placed automatically in the top-left.
2. `tiles/folder/`:
   - Render shows a preview of the first 4 child icons. Tapping opens the folder.
   - In edit mode, tapping opens it for editing in the grid editor (breadcrumb navigation).
3. `tiles/page-link/`: props `{ pageId | profileId }`. It switches locally (uses `flow.page` from 03-builder/06).
4. Context rules (04-gnome-extension/04) may target top-level pages only.

## Scope Limits
- No moving tiles between folders by drag. Cut/paste can be added later.

## Dependencies
- None.

## Check When Done
- [ ] A folder with 6 tiles opens, its tiles work, and back returns. (tests: `tiles/folder/folder.test.tsx`, daemon `config/store.test.ts` "tiles inside folders"; phone check in TESTING.md "05/06")
- [x] Nesting deeper than 3 is rejected on save. (tests: `protocol/folders.test.ts`, daemon `config/store.test.ts`)

## Notes (as built)
- **One walker for all tiles:** `packages/protocol/src/folders.ts` (`folderPage`, `tilesOnPage`, `allTiles`, `mapTiles`, `MAX_FOLDER_DEPTH`). Code that means "every tile in the config" must use it, never `page.tiles` alone: today the daemon's tile lookup (`invoke`, sliders) and action checks, `gitDirsInConfig`, the deck's `invalidTiles`, `brokenPageLinks`, copies (`freshId`), import check, tile counts. `replacePage` also reaches pages inside folders.
- **Schema:** not recursive. `config.ts` builds one tile and page schema per level, deepest first; at the last level a folder is refused without looking inside, so endless nesting costs nothing. A folder's `props.page` goes through the same `Page` schema as a real page (bounds, overlaps, props, defaults). Ids are unique across pages, folder pages and all tiles. `TILE_TYPES.folder.propsSchema` only checks that a page is there; `Tile` does the rest because it knows the depth.
- **Depth:** 3 folders inside each other below a page. "+" stops offering Folder at the third level.
- **Back control:** a bar above the folder's grid (`ui/FolderBar.tsx`: back at the top left, then the path), not a tile in the grid. No cell is reserved or covered, so the folder's grid is the saved one, cell for cell. Edit mode shows the same bar. On the deck the settings/connection cell sits in that bar too.
- **Open folders** are local to the phone: `folders` (tile ids) in `state/nav.ts`, not remembered over a reload. The folder's grid *replaces* the page's grid, so tiles behind it can't be tapped and don't subscribe. Any page or profile switch (swipe, link, context rule) closes it. If the folder is deleted elsewhere, the nearest folder or page that is left shows.
- **Android Back** (`state/folderHistory.ts`): one browser history entry per open folder; Back closes one level. Closing it any other way removes the entry again.
- **Edit mode:** tap a folder → its contents. The pencil in the bar (or holding the folder tile) opens the folder's own tile settings; the ruler changes its grid size. A folder with a faulty tile inside gets the red mark too. Deleting a folder says how many tiles went with it; Discard undoes it, as with any delete.
- **Folder tile:** a preview of its first four tiles in reading order; an icon chosen in the inspector replaces the preview.
- **Page link:** `{pageId}` or `{profileId}` (both: the page wins, like `flow.page`). `{}` is allowed and does nothing, so a new tile can be saved before it has a target. Works without a connection, as do folders. A deleted target is flagged and blocks Save, exactly like "Go to page" buttons.
- Context rules, the fallback page and page links can only target top-level pages.
- Both types are on by default, but a config that already has `settings.enabledAddons` needs them switched on in Settings → Add-ons.
