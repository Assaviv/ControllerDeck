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
- [ ] A folder with 6 tiles opens, its tiles work, and back returns.
- [ ] Nesting deeper than 3 is rejected on save.
