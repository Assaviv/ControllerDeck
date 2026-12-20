# 04 – Tile inspector

## Goal
Edit a selected tile's appearance and type, with a slot for type-specific settings and its action.

## Implementation
1. `src/builder/TileInspector.tsx`: a bottom sheet on the phone, a right panel on the PC.
2. Fields:
   - label
   - icon: a searchable picker over `lucide-react` names, or an emoji
   - colour: a preset palette plus a custom colour
   - type: changing it keeps the position but resets `props` after confirmation
   - size (w×h)
3. Slots for type-specific editors (filled by add-ons, 05/01) and the Action section (05).
4. Live preview of the tile.

## Scope Limits
- No image upload for icons. That can come later.

## Dependencies
- None new (`lucide-react` is already in use).

## Check When Done
- [ ] Changing the label, icon or colour is reflected live and persists after save.
- [ ] Icon search finds "terminal", "search" and "play".
