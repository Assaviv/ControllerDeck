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
- [ ] Button works the same as before the migration.
- [ ] Disabling Button hides it from the add sheet, and existing Button tiles render disabled.
- [ ] Tile props that don't match the schema are rejected on save.
