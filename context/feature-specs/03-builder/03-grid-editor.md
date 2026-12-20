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
- [ ] Drag and resize work with touch on the phone and with the mouse on the PC.
- [ ] An overlapping drop is impossible. The saved config passes the 01 validation.
- [ ] Discard restores the previous layout.
