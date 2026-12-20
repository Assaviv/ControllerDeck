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

## Check When Done
- [ ] Switching windows on the PC updates a debug line on the phone within 200ms.
- [ ] Disabling the extension → `shellAvailable=false` and the daemon keeps running. Re-enabling recovers.
