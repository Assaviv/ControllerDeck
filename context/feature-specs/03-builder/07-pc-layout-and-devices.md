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
