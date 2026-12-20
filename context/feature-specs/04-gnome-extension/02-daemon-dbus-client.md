# 02 – Daemon D-Bus client + `context` message

## Goal
The daemon tracks the active window and pushes it to the phone.

## Implementation
1. Protocol: `context{wmClass, appId, title, workspace}` (S→C). It is sent on change, and right after `hello.ok`.
2. `apps/daemon/src/dbus/shell.ts`: connect with `dbus-next` to the session bus and get a proxy for `org.controllerdeck.Shell`.
   - Subscribe to `ActiveWindowChanged`.
   - Watch for the name owner going away or coming back (`NameOwnerChanged`), and expose `shellAvailable`.
3. Keep `currentContext` in memory. Broadcast `context` only when wmClass, appId or title change.
4. The systemd unit needs the session bus: user units have `DBUS_SESSION_BUS_ADDRESS` by default. Verify this.
5. Report the health status for 03-builder/07.

## Scope Limits
- No rules here (04).

## Dependencies
- `dbus-next`.

## As built
- Protocol: `context{shellAvailable, window: {id, wmClass, appId, title, workspace} | null}`. `id` is the uint64 window id as a decimal string (parsed from the raw JSON text, so no precision loss above 2^53). `window` is null when nothing has focus or the extension is unavailable.
- `apps/daemon/src/dbus/shell.ts`: `ShellClient` + `createDbusTransport` (proxy built from embedded XML, so it exists before the extension does). `apps/daemon/src/context/store.ts`: `ContextStore` (dedupe on wmClass/appId/title; id/workspace-only changes are stored but not broadcast).
- `server.ts`: `context` is sent right after `hello.ok` (`AuthContext.onAuthenticated`) and broadcast to authenticated sockets on change. `app.deck.context.available` is the health flag for 03-builder/07.
- Deck: `ui/ContextLine.tsx` debug line under the header.
- systemd: `systemctl --user show-environment` has `DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus`, so the user unit needs no extra config.

## Check When Done
- [ ] Switching windows on the PC updates a debug line on the phone within 200ms. *(Signal → `context` measured < 200 ms on a private bus and in a headless gnome-shell with the real extension; the phone check is pending.)*
- [x] Disabling the extension → `shellAvailable=false` and the daemon keeps running. Re-enabling recovers. *(Verified with the real extension in headless gnome-shell, and in unit tests.)*
