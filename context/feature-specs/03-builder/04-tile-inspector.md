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
- [x] Changing the label, icon or colour is reflected live and persists after save. (`builder/Inspector.test.tsx`: draft + preview update live; save sends the draft in `config.put`; daemon smoke run accepted a builder-made tile. Look on the real phone still pending.)
- [x] Icon search finds "terminal", "search" and "play". (`Inspector.test.tsx`)

## Implementation notes
- Files: `apps/deck/src/builder/TileInspector.tsx` (sheet/panel, preview, colour, size, type + `TYPE_EDITORS` slot for 05/01), `IconPicker.tsx`, `ui/icons.tsx` (`TileIcon`, `iconFor`, `ICON_NAMES`), `ui/iconset.ts` (curated icons), `ui/colors.ts`. `TileMenu.tsx` is gone.
- Layout: one element; below `lg` it is a fixed bottom sheet (max 90dvh, scrolls, sticky Delete/Done footer), at `lg` (≥1024px) a static 420px panel right of the grid. Section order: preview, "What does it do?" (03/05), Look (label, icon, colour), Size, Type.
- Every edit calls `setDraft` at once (the grid behind updates too). `setDraft` now also clears a stale `saveError`.
- Icons: a curated set of 253 lucide icons imported eagerly (+~62 KB raw / ~20 KB gzip in the bundle), not `lucide-react/dynamic` (that would emit ~1,700 lazy chunks that the PWA precache would all download). Anything in `tile.icon` that is not a lucide-style name (`^[a-z][a-z0-9-]*$`) is drawn as text, i.e. an emoji. Legacy names `volume`, `volume-2`, `volume-down`, `maximize`, `maximize-2` still render.
- Colour: "Automatic (by action)" clears `tile.color`; presets are the same vivid `PALETTE` the automatic colours use, plus rainbow and a custom `<input type=color>`.
- Size: −/+ steppers through `layout.resizeTile` / `fits`; + is disabled when the grid edge or another tile is in the way.
- Type: shows "Button" only (changing type arrives with 05/01's registry).
