# 01 – Tile add-on registry

## Goal
A single, extendable way to define tile types, and the ability to enable or disable them.

## Implementation
1. `packages/protocol/src/tiles.ts`: `TILE_TYPES` with each type's `propsSchema` (zod). `Tile.props` is validated by `type` (a discriminated refinement in the config schema).
2. `apps/deck/src/tiles/registry.ts`: `defineTile({type, title, icon, defaultSize, minSize, Render, Editor?, hasAction})`. Auto-import from `tiles/*/index.ts`.
3. Migrate Button to `tiles/button/`.
4. Grid and inspector render through the registry. The add-tile sheet lists the enabled types.
5. Settings → "Add-ons" screen: toggle each type and see a description of it.
6. Send `catalog.tileTypes` from the daemon (the type list), so both sides agree.

## Scope Limits
- Only the registry and Button. The other types come in 02–06.

## Dependencies
- None.

## Check When Done
- [x] Button works the same as before the migration. (tests: existing Grid/editor/inspector suites unchanged and green, plus `tiles/addons.test.tsx` "Button parity": colour, icon, label, aria-disabled, busy → ok feedback, flow.page, offline disabled; phone check in TESTING.md "05/01")
- [x] Disabling Button hides it from the add sheet, and existing Button tiles render disabled. (tests: `tiles/addons.test.tsx` "editor with Button off", "disabled and unknown tile types on the deck")
- [x] Tile props that don't match the schema are rejected on save. (tests: `protocol/tiles.test.ts`, daemon `config/store.test.ts` "rejects button props…", deck `invalidTiles` blocks Save)

## Notes (as built)
- **Protocol** `packages/protocol/src/tiles.ts`: `TILE_TYPES` = `{button: {title, description, propsSchema, defaultEnabled}}`. Button's props schema is `z.strictObject({})`: label, icon, colour and action are tile fields every type shares. The props check is a `superRefine` on `Tile` itself (so every config parse runs it and the issue path ends in `…tiles.N.props.field`); `Tile.type` stays a plain string in TS so the deck's registry can look up any string, and the refinement rejects unknown types. The live config and `context/examples/config.json` still parse (only `button` tiles, `props: {}`, `settings: {}`).
- **`settings` is now a strict object**: `{enabledAddons?: TileType[]}`. Unknown keys and unknown add-on names are rejected. Absent `enabledAddons` = each type's `defaultEnabled`; once toggled the full list is written, so a type added later starts off for that config (opt-in, as "enable add-ons" implies).
- **Why config-wide, not per device:** the add sheet edits the shared layout, and a tile type switched off on one phone but used on the page another phone shows would make the layout mean different things per device. Per-device choices (vibration, auto-switch, profile/page) stay in localStorage. Toggling saves at once with `quickSave` (like a tile reorder), one change at a time, only while online and not editing.
- **Deck registry** `apps/deck/src/tiles/`: `define.ts` (`defineTile`, prop types), `registry.ts` (`TILE_DEFS`, `tileDef`, `enabledTypes`, `addableTypes`, `setAddonEnabled`, `inertReason`), one folder per type with `index.ts` default-exporting `defineTile({type, icon, defaultSize, minSize, defaultProps?, hasAction, Render, Preview, Editor?})`. Title and description come from the protocol entry, so the daemon's `catalog.tileTypes` and the deck can't drift.
- **Auto-import:** `import.meta.glob('./*/index.ts', {eager: true, import: 'default'})`. Vite turns it into static imports at build time and vitest runs the same transform, so app and tests see the same list with no index file to keep in sync. `defineTile` lives in `define.ts`, not in the registry, to avoid an import cycle (registry → tile module → registry).
- **Render vs Preview:** `Render` is the live tile in the play grid; it gets a `host` (cell style, dnd-kit long-press handle, `lifted`) for its root element, plus `disabled` and `onNavigate`. `Preview` is the static face inside a caller-owned coloured box (edit grid, inspector preview, drag ghost; `compact` for the inspector). Destructure `host` before use (React compiler lint).
- **Off / unknown tiles:** `InertTile` keeps the tile's place and colour under a dark overlay with "Add-on off" or "Unknown tile", `aria-disabled`, no press, still long-press movable. In the edit grid they get a badge and the inspector explains; they can still be moved and deleted. A tile type the deck doesn't know is impossible from the PC (the daemon rejects it), but would render as "Unknown tile" rather than crash.
- **Daemon** sends `catalog.tileTypes: [{type, title, description, defaultEnabled}]`. The add sheet only offers types that are on *and* listed by the PC (before the catalog arrives the deck's own list is used; the daemon validates on save anyway). The catalog fixture didn't change (its snapshot is `registry.catalog()`, the connectors only).
- `minSize` is enforced by the inspector steppers and corner-resize in the editor; a new tile takes `defaultSize`, or `minSize` if only that fits at the tapped cell.
- Ready for 02–06: a type adds its zod props schema to `TILE_TYPES` and a folder under `tiles/`; `hasAction: false` hides the Action section; `Editor` shows under Type in the inspector.
