# 03 – Grid editor

## Goal
In edit mode the user can add, move, resize and delete tiles on a page, and change the page's columns × rows.

## Implementation
1. Entering edit mode: long-press the empty background for 600ms, or use the pencil in settings, on the phone. On the PC, use the "Edit" button. The deck stops invoking while in edit mode.
2. `src/builder/GridEditor.tsx`:
   - `@dnd-kit/core` for drag, with snapping to grid cells.
   - Resize handles on the bottom-right corner.
   - Collision rule: a drop on an occupied cell is refused (the tile shakes and snaps back).
3. An empty cell shows "+" → opens the add-tile sheet, which lists the enabled tile types; 05/01 provides the list.
4. Delete via the inspector, or by dragging to the trash zone.
5. A page settings sheet holds name, cols and rows. Shrinking the grid is refused while it would cut off tiles, and the blocking tiles are listed.
6. Save/Discard bar → `config.put`.

## Scope Limits
- No multi-select. The tile type list is hard-coded to Button until 05/01.

## Dependencies
- `@dnd-kit/core`, `@dnd-kit/modifiers`.

## Check When Done
- [ ] Drag and resize work with touch on the phone and with the mouse on the PC. (Needs a manual check.)
- [x] An overlapping drop is impossible. The saved config passes the 01 validation. (`builder/layout.test.ts`; `save()` runs `Config.safeParse` before sending, `state/config.test.ts`.)
- [x] Discard restores the previous layout. (`state/config.test.ts`, grid edit flow.)

## Implementation notes
- Files: `apps/deck/src/builder/` — `layout.ts` (pure: `fits`, `collisions`, `moveTile`, `resizeTile`, `addTile`, `removeTile`, `findFreeCell`, `blockingTiles`, `resizeGrid`, `currentPage`, `replacePage`), `GridEditor.tsx`, `EditableDeck.tsx` (play/edit switch, long-press entry, `EditButton`), `EditBar.tsx`, `AddTileSheet.tsx` (`TILE_TYPES`, Button only), `PageSettingsSheet.tsx`, `TileMenu.tsx` (temporary until 03/04), `Sheet.tsx`, `useLongPress.ts`.
- Edit mode = the store has a `draft`. `isEditing()` (state/config.ts) guards `Grid`'s invoke, and the play grid is unmounted while editing anyway.
- Entry: 600ms long-press on the deck background (not on a tile), "Edit layout" in Settings, or the header "Edit" button (shown at `md:` width and up). Allowed only when paired, live (not stale) and a page exists.
- dnd-kit: `MouseSensor` (5px distance) + `TouchSensor` (200ms delay, 8px tolerance). A custom modifier snaps moves to the cell step; resize uses the raw delta and shows an outline preview (green = fits, red = refused). The drop target is computed from the delta in cells and clamped into the grid; a refused drop shakes the tile (Web Animations API) plus an error vibration.
- Trash zone appears at the bottom while dragging a tile (`pointerWithin` collision). Tap a tile, or hold it still and release, to open the tile menu (Delete). 03/04 replaces `TileMenu` with the inspector via `onTileMenu`.
- New tiles: `nanoid()` id, `type: 'button'`, 1×1, label "New", no action (so it does nothing until 03/05 adds the action picker).
- `save()` now validates the draft with the protocol `Config` schema first and sets `saveError` (also "not connected to the PC" when the socket is down). The bar shows `config.invalid` / local errors and the conflict text; the existing banner offers Reload.
- Page shown/edited is still the active profile's first page; 03/06 can make `currentPage` take a page id.
- Tests: `builder/layout.test.ts`, `builder/EditableDeck.test.tsx` (happy-dom + Testing Library: add, delete, page settings, blocked shrink, save → put), `ui/Grid.test.tsx` (no invoke while editing), store tests in `state/config.test.ts`. Root `vitest.config.ts` now includes `*.test.tsx`.

## Turned pages (2026-12-22)
- A page made for the other way of holding the phone is turned with it: every tile keeps its physical place on the glass, and only its icon and text turn. A 6×3 page held upright shows as 3×6, its left column on top. Chosen over a setting that locks a page to one orientation.
- Only the view turns (`apps/deck/src/ui/turn.ts`). The config keeps the page as it was made. Reordering, folders and edit mode work on the turned view, and changes are turned back when stored; "Page settings" shows the saved columns and rows.
- Square pages and PCs (no coarse pointer) are never turned. It goes by `screen.orientation`, not by the window's shape, because the on-screen keyboard changes that.
- Held upright, the phone can't tell which side was up before, so it assumes the usual one (turned to the left).
