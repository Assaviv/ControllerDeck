# 02 – Bluetooth link on the PC

## Goal
When Bluetooth is turned on for ControllerDeck, a paired phone can connect to the daemon over RFCOMM and use every feature it has over the cable.

## Implementation
1. **Shared link code** (`packages/protocol/src/serial-link.ts`, class `SerialLink`, used by both ends; written before 02 and 03 so they can't disagree). It turns the byte stream into messages and back, and has no timers or sockets of its own.
   - Small frames: kind (1 byte), length (2 bytes), payload up to 900 bytes. Messages are split over frames. Lines of JSON, the first idea, could deadlock: with a large message going each way, a confirmation could not get out in the middle of a line.
   - **Confirmed pieces.** One large write locks the link up ([01](01-feasibility.md), row 9), so at most 8 KiB is on its way unconfirmed.
   - Messages stay in order: a small one waits for a large one ahead of it.
   - The daemon sets `maxMessage` to 4 KiB until `hello`; after that it is 1 MiB, the same as the WebSocket.
2. **Link frames** besides messages: confirmation, ping / pong (ping after 5 s of silence, give up after 12 s) and close with a code and reason, so the phone can tell "revoked" from "out of range".
3. **Small socket interface** (`apps/daemon/src/ws/socket.ts`): `handleConnection` and the services take the `ws` library's `WebSocket` type but use only `send`, `close`, `readyState`, `OPEN` and the `message` / `close` events. Introduce a `DeckSocket` interface with just those, and use it in their place. The WebSocket already satisfies it, so the cable path does not change.
4. **Helper process** (`apps/daemon/src/bluetooth/helper.py`): Node has no RFCOMM sockets, so a small Python helper does it, as the trackpad already does for ydotoold. It registers the service, accepts a connection and copies bytes between it and its stdin/stdout. It does not parse messages.
   - Options: our UUID, `Name: "ControllerDeck"`, `Role: "server"`, `RequireAuthentication: true` and `RequireAuthorization: false` (the pairing is the permission; 01 saw no prompt).
   - A fixed RFCOMM `Channel` is required. If it is taken, try the next free one: the phone looks the channel up by UUID, so it can change.
   - One connection at a time. **The newest wins**, so a phone that dropped and came back is not blocked by its own dead link.
   - It tells the daemon about connects and disconnects, so data from an old link can never be read as part of a new one.
   - It exits when its stdin closes, so it never outlives the daemon.
5. **Service** (`apps/daemon/src/bluetooth/service.ts`): starts and stops the helper, turns its connection into a `DeckSocket`, and calls the same `handleConnection`.
   - Extend `exec.pipe()` with an option to read stdout. It stays argv-only with `shell: false`.
   - Helper died: restart with backoff, 1 s to 30 s. Bluetooth turned off or missing: wait for it to come back, without errors in a loop.
   - Slow link: when more than 64 KB is waiting to be sent, drop `state.patch` messages for a key that has a newer value waiting. Results, errors and config are never dropped.
   - The device must send a valid `hello` or start pairing within 10 s; while a pairing code is open, the code's own time limit applies.
6. **On/off switch:** `settings.bluetooth: boolean` in the config (absent = off). Turning it off closes the link and unregisters the service at once.
7. **Health:** `health` gains the Bluetooth state: off, no adapter, Bluetooth turned off, missing Python packages, waiting, or connected.

## Scope Limits
- The cable path, the `127.0.0.1` listener and the adb watcher are not touched, apart from the type change in step 3.
- The daemon never pairs, trusts or removes Bluetooth devices, and never turns the adapter on or off. The user does that in GNOME Settings.
- The hook route (`/hooks/claude`) is not reachable over Bluetooth.

## Dependencies
- `python3-dbus` and `python3-gobject` (system packages). `install.sh` checks for them.

## Check When Done
- [x] Link tests: pieces split anywhere, including inside a Hebrew character; a message over the limit; bad data; the window; ping and close. (`packages/protocol/src/serial-link.test.ts`)
- [ ] The existing server tests for pairing, invoke, config and status also pass over a fake Bluetooth link.
- [ ] Any message before `hello` other than `hello` / `pair.*` closes the link. So does 10 s of silence.
- [ ] Revoking the phone closes its Bluetooth link, and the phone shows that it was revoked.
- [ ] With the setting off, `bluetoothctl show` does not list our UUID.
- [ ] 200 KB each way arrives complete, also both ways at once.
- [ ] A device that isn't paired with the PC cannot connect.
- [ ] Killing the helper: it comes back, and the phone reconnects.
- [ ] A drag lock on the trackpad is released when the link drops.
- [ ] The daemon still listens on loopback only.
