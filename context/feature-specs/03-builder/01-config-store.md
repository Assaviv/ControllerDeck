# 01 – Config store

## Goal
A validated, versioned config file on the PC that describes every profile, page and tile.

## Implementation
1. `packages/protocol/src/config.ts`:
   - `Config {version:1, rev:number, activeProfileId, profiles: Profile[], contextRules: ContextRule[], settings}`
   - `Profile {id, name, pages: Page[]}`
   - `Page {id, name, grid:{cols:2–8, rows:2–12}, tiles: Tile[]}`
   - `Tile {id, type, pos:{x,y,w,h}, label?, icon?, color?, props: Record<string,unknown>, action?: {connector, params}}`
   - Refinements: tiles stay inside the grid and don't overlap, and ids are unique.
2. `apps/daemon/src/config/store.ts`:
   - Load on start. If the file is missing, write the starter profile from 06; until then, an empty page.
   - `put(next, expectedRev)`:
     1. Validate the schema.
     2. Validate each `action` against the registry's connector schema.
     3. If `rev` differs → reject with `conflict`.
     4. Otherwise write atomically (temp file + rename, mode 0600), set `rev+1`, and keep the previous file in `history/<rev>.json` (the newest 20 are kept).
3. Hand-editing: a chokidar watcher reloads the config when the file is changed externally. An invalid file is logged and ignored, and the last good config is kept.
4. `resolveTileAction(tileId)` is used by `invoke{tileId}`.

## Scope Limits
- No UI. Migration code waits until after v1.

## Dependencies
- `chokidar`, `nanoid` (ids).

## Check When Done
- [x] Tests: overlap or out-of-bounds → rejected. Unknown connector or bad params in an action → rejected. A stale rev → conflict.
- [x] Killing the daemon mid-write never leaves a corrupted file (atomic rename).
- [x] `history/` keeps no more than 20 versions.

## Implementation notes
- Schema: `packages/protocol/src/config.ts`. Ids are unique across the whole config (profiles, pages and tiles), so `resolveTileAction(tileId)` needs no page.
- Store: `apps/daemon/src/config/store.ts` (`ConfigStore`). Action checks go through an injected `ActionValidator` (`config/actions.ts`); the server passes `validatorFromConnectors(connectors)` over the skeleton's map. 02-core-connectors/01 swaps in the registry.
- A config file that is invalid at startup is moved to `config.invalid-<time>.json` and the default is written. Invalid edits while running are logged and ignored.
- Hand edits that keep the same `rev` are bumped to `rev+1` in memory, so clients see a new revision.
- `ConfigStore` emits `change(config, 'put' | 'external')` for 03/02 to broadcast. The server exposes it as `app.config`.
- The crash test throws in the rename step. The original file stays intact and the temp file is removed; a leftover temp file from a real crash is ignored on load.
- Left open: `invoke{tileId}` (02-core-connectors/01, marked TODO in `invoke.ts` and `messages.ts`); `config.get/put` over the WebSocket (03/02); the starter profile (03/06, TODO in `config/defaults.ts`).
