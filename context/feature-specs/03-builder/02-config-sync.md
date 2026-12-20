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
- [ ] Edit the JSON by hand on the PC: the phone updates within 1s.
- [ ] Two clients saving with the same rev: the second gets a conflict and the reload banner.
- [ ] Tiles invoke by `tileId`. An invoke with a tampered `tileId` → `ok:false`.
