# 02 – Config sync

## Goal
The phone and the PC browser always show the same config. An edit on one appears live on the other.

## Implementation
1. Protocol: `config.get` → `config{config}`. `config.put{config, expectedRev}` → `config.ok{rev}` or `config.conflict{current}`. Broadcast `config.updated{config}` to every authenticated socket.
2. Daemon: wire the messages to the store from 01. A file change from the watcher also broadcasts.
3. Deck: `src/state/config.ts` is a Zustand store holding `config`, `draft` (for edit mode), `save()` and `discard()`.
   - On `config.updated` while not editing, replace the config.
   - While editing, show a "changed elsewhere — reload?" banner.
4. The deck renders from the config (the hard-coded skeleton tiles are removed). `invoke` switches to `{tileId}`.
5. Offline: the last config is cached in IndexedDB so the grid still renders, greyed out, while disconnected.

## Scope Limits
- Whole-document replacement only. No patches and no CRDT.

## Dependencies
- `zustand`.

## Check When Done
- [ ] Edit the JSON by hand on the PC: the phone updates within 1s. (Automated: a hand edit is broadcast as `config.updated` to connected sockets, `ws/config-sync.test.ts`. Needs the phone.)
- [ ] Two clients saving with the same rev: the second gets a conflict and the reload banner. (Automated: the daemon answers `config.conflict`, and the deck store raises `changedElsewhere`. There is no edit UI until 03/03, so the banner can't be reached on the phone yet.)
- [x] Tiles invoke by `tileId`. An invoke with a tampered `tileId` → `ok:false`.

## Implementation notes
- Protocol (`packages/protocol/src/messages.ts`): `config.get` → `config{config}`; `config.put{config, expectedRev}` → `config.ok{rev}`, `config.conflict{current}` or **`config.invalid{error}`** (added: a put that fails validation needs an answer too); `config.updated{config}` is broadcast. `ConnectorId` moved to `ids.ts` so `messages.ts` can import `Config` without an ES module cycle.
- Daemon (`apps/daemon/src/ws/config-sync.ts`): handlers only reach the authenticated layer (`Session.handle`); an unauthenticated `config.*` closes with 4401. Broadcast goes to every socket in `ctx.sockets` (authenticated only) on the store's `change` event, so puts from any client and valid hand edits both reach everyone. The putter gets `config.updated` first, then `config.ok`.
- WebSocket `maxPayload` raised from 64 KiB to 1 MiB, because a whole-config put can outgrow 64 KiB.
- `invoke{tileId}` (`invoke.ts`, `resolveTile` option): the action comes from `ConfigStore.resolveTileAction`. An unknown tile or a tile with no action → `ok:false, 'unknown_tile'`. The saved params are re-validated by the registry before running. The protocol already refuses `params` next to `tileId` (closed 1008).
- `server.ts` loads the connector registry before the `ConfigStore` and passes `registry.validateAction`. `validatorFromConnectors` stays only for tests.
- Deck: `src/state/config.ts` is a vanilla Zustand store (`createConfigStore({send, cache})`, unit-tested in node) plus `initConfigSync(socket)`. It sends `config.get` after every `hello.ok` and caches every live config in IndexedDB (`controllerdeck.config`). A cached config renders with `stale: true`, and the grid stays greyed out until the live one arrives. Our own save is recognised by `rev === savingRev + 1`, so it doesn't raise the banner.
- Grid renders the active profile's **first** page (page navigation is 03/06) at each tile's `pos`. Tile `icon` names map to a small lucide set in `ui/icons.ts`; the default config's Google tile got `icon: 'globe'` (only affects freshly written configs).
- `ChangedElsewhereBanner` is mounted, but nothing opens a draft until the grid editor (03/03).
