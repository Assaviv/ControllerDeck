# 07 – PC layout, devices, import/export

## Goal
Make the PC browser a comfortable builder, and add the management screens: paired devices, import/export, history.

## Implementation
1. PC browser access: a browser on the PC also has to pair (same flow, code in the notification). It is labelled as "PC browser".
2. Responsive layout at ≥1024px: page list on the left | grid preview (phone aspect ratio) in the centre | inspector on the right.
3. Devices screen: list `{name, createdAt, lastSeen, connected}` and revoke (`devices.revoke{deviceId}`). Revoking disconnects that device's socket.
4. Export: download `config.json`. Import: upload → validate → preview a diff summary (counts of profiles, pages and tiles) → put.
5. History: list `history/*.json` with timestamps, "Restore" (puts it as the new rev).
6. Status panel: whether adb is connected, ydotoold is healthy, and the GNOME extension is present (filled in by 04).

## Scope Limits
- No cloud backup.

## Dependencies
- None new.

## Check When Done
- [ ] Building on the PC updates the phone live.
- [ ] Revoking the phone forces it back to the pairing screen.
- [ ] Importing an invalid file is rejected with the reason. Restoring a history version works.

## As built (`feat/pc-builder`)
- **Protocol** (`packages/protocol/src/admin.ts`): `devices.list` → `devices{devices: [{deviceId, name, createdAt, lastSeen, connected, current}]}`; `devices.revoke{deviceId}` → the updated `devices` list (or `error unknown_device`); `history.list` → `history{entries: [{rev, savedAt}]}` (newest first, `savedAt` = file mtime); `history.get{rev}` → `history.version{rev, config}` (or `error history_not_found` / `history_invalid` with the reason); `health.get` → `health{adb: [{serial, state, model?, reverse}] | null, ydotoold, shellExtension}`. Replies go only to the asking socket; only authenticated sockets get them (4401 otherwise).
- **Revoke** reuses `revokeDevice` (removes the token hash from `devices.json`, closes the device's sockets with 4401). The phone reconnects, its token gets `auth.failed`, and it shows the pairing screen. A device may revoke itself (the deck asks to confirm and says it will have to pair again).
- **Restore is not a separate write path**: the deck fetches the version with `history.get`, shows the summary and sends an ordinary `config.put` with the current rev, so it is validated like any save and becomes a new rev (the replaced config goes to the history, so a restore can be undone). Import works the same way after client checks (JSON → protocol `Config` schema → each tile's action against the catalog schema, `invalidTiles`); the daemon still validates on put and its `config.invalid` reason is shown.
- **Config store**: `replace(next)` puts a whole config outside edit mode (not optimistic); the outcome goes to `replaceResult`, not the edit bar's `saveError`.
- **Status panel** reads what the daemon already has: the adb watcher's devices (`adbState`, wired in `main.ts`; `null` in tests), the ydotoold socket's existence (no command is run) and the GNOME extension's D-Bus presence (`ContextStore.available`).
- **UI**: Settings → **Devices, backup and status** (`apps/deck/src/ui/manage/ManageSheet.tsx`, only while paired and online). PC edit layout at Tailwind `lg` (≥1024px): `PageRail` (pages of the shown profile) | the grid editor in a phone-shaped frame (9∶19.5, or 19.5∶9 when the page has more columns than rows) using the page's own cols×rows | the inspector (or a placeholder). Below 1024px nothing changes (all new layout classes are `lg:`-only).
- **PC browser label**: the pairing screen pre-fills "PC browser" (and says "Pair this browser") when the user agent is not mobile; it is still editable.

