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

## Notes (as built)
- **`DeckSocket`** (`ws/socket.ts`) replaces the `ws` type in `handleConnection` and the services. It also has `once`/`off` for `close` (prompts use them) and an optional `authenticated()`, which `Session` calls when `hello` succeeds; the WebSocket has none, so nothing changes for the cable.
- **Helper** (`bluetooth/helper.ts`): the Python script is a string in the TypeScript file and runs as `/usr/bin/python3 -I -c <script> <uuid>`, like the ydotoold helper. A `.py` file would need a copy step, and could differ from the build that talks to it. It is Fedora's own Python on purpose: the D-Bus packages belong to it, not to one from mise.
  - Both pipes carry frames: kind (1 byte), link number (4), length (4), payload. Every connection gets a new number, and both sides ignore frames of a number that isn't the current one.
  - One GLib loop and non-blocking sockets, so a stuck phone holds nothing up. To hang up, it sends what is waiting and gives the phone 1 s to close first.
  - **BlueZ keeps its own copy of the connection's socket**, so closing ours is not enough to disconnect the phone: the helper calls `shutdown()` first.
  - **A taken channel is not reported by BlueZ 5.88**: `RegisterProfile` succeeds, the failure is only in its log, and nothing listens (`ext_start_servers` in `src/profile.c`). So the helper first tries to bind each channel from 22 to 30 on the adapter's address and registers the first free one. This probe is not covered by a test, because it needs a real adapter.
  - It asks BlueZ nothing while `bluetoothd` isn't running, because a D-Bus call would start it.
- **Service** (`bluetooth/service.ts`): starts only once the daemon's port is open, so a second daemon that fails to start registers nothing. If the helper needs more than 3 s to leave, it is killed. Failures are logged when the state changes, not on every retry. Missing packages are looked for again every 30 s.
- **10 s to say hello** starts again while a pairing code is open, so there are 10 s left for `hello` after pairing, or after the code runs out. A phone that sits on the pairing screen without asking for a code is disconnected with 4401 `no hello`.
- **Slow link** (`bluetooth/socket.ts`): above 64 KB waiting, status values are held outside the queue, the newest per key, and sent when it drops below that.
- **Pairing attempts:** 5 wrong codes cancel a code, but reconnecting gave a new code and 5 more. For Bluetooth only, wrong codes now count across connections: after 5, no new code for 2 minutes (`pair_busy`, which the phone shows as "Try again in 2 minutes"). The cable's rules are unchanged.
- **Health:** `bluetooth` is absent while switched off, instead of an `off` value, because an older deck refuses a message with an unknown field. There is one extra value, `failed`: the helper stopped and is being restarted. `connected` means after `hello`.
- **Older deck and the setting:** a deck built before this refuses a config that contains `settings.bluetooth`. It has to be updated over the cable before Bluetooth is turned on.
- **Turning it off from a phone on Bluetooth** closes that link before `config.ok` arrives (close code 1001, `bluetooth off`). 04 should treat that close as the answer.
- `SerialLink` was not changed.

## Check When Done
- [x] Link tests: pieces split anywhere, including inside a Hebrew character; a message over the limit; bad data; the window; ping and close. (`packages/protocol/src/serial-link.test.ts`)
- [x] The existing server tests for pairing, invoke, config and status also pass over a fake Bluetooth link. (The same flows, written for it: `bluetooth/bluetooth.server.test.ts`.)
- [x] Any message before `hello` other than `hello` / `pair.*` closes the link. So does 10 s of silence.
- [ ] Revoking the phone closes its Bluetooth link, and the phone shows that it was revoked. (The link closes with 4401 in the tests; what the phone shows needs 03.)
- [ ] With the setting off, `bluetoothctl show` does not list our UUID. (The helper unregisters, tested against a fake BlueZ; not checked on the real one.)
- [ ] 200 KB each way arrives complete, also both ways at once. (Tested on fake links; not over the air.)
- [ ] A device that isn't paired with the PC cannot connect. (The option is set; needs a real device.)
- [ ] Killing the helper: it comes back, and the phone reconnects. (Restart tested; the phone's side needs 03.)
- [x] A drag lock on the trackpad is released when the link drops.
- [x] The daemon still listens on loopback only. (The listener was not touched.)
