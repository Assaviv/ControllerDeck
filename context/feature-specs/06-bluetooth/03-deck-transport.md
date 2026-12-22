# 03 – Bluetooth transport on the phone

## Goal
The deck works the same over Bluetooth as over the cable, and moves between the two by itself.

## Implementation
1. **Split `DeckSocket`** (`apps/deck/src/net/socket.ts`) into the part that stays (requests, timeouts, listeners, reconnecting) and a `Transport` with `open`, `send`, `close` and events:
   - `net/wsTransport.ts`: today's WebSocket code, moved without changes in behaviour.
   - `net/serialTransport.ts`: Web Serial, with the shared framing and link messages from [02](02-daemon-link.md).

   Tiles, stores and the builder keep using `socket` and don't know which one is active.
2. **Serial transport:**
   - `choose()` calls `navigator.serial.requestPort()` with our UUID as filter. It must be called from a tap.
   - `open()` uses a port already granted, from `getPorts()`, and starts one read loop. No tap is needed, also after Chrome was restarted. `getPorts()` lists every service of the PC, so pick the one with our UUID.
   - Open with `bufferSize: 65536`; the default is 255 bytes. Writes go through one queue, so messages never mix.
   - A read error, the end of the stream or 12 s of silence closes it. The port is always released, or the next `open()` would fail.
3. **Which connection to use** (`net/connection.ts`), a per-phone setting `connection: 'auto' | 'usb' | 'bluetooth'`, default `auto`:

   | Setting | Behaviour |
   |---|---|
   | `auto` | Try the cable. If it doesn't answer and a PC was granted, use Bluetooth. |
   | `usb` | Exactly today's behaviour. Bluetooth is never touched. |
   | `bluetooth` | Bluetooth only, even with the cable in. |

   - **On Bluetooth in `auto`:** check for the cable every 5 s while the app is visible. When it answers, switch to it once no action is waiting for a result, no finger is on the screen and the user isn't editing.
   - **Cable pulled out:** go to Bluetooth at once, without waiting for the reconnect delay.
   - Only one connection is live. The old one is closed before `hello` is sent on the new one.
4. **Switching is a reconnect.** `hello`, the subscriptions and the config are sent again, as after a cable replug today. Unsaved edits survive, and Claude sounds, vibration and speech don't repeat: the existing reconnect rules cover both.
5. **An action in flight when the link drops** fails with the normal error feedback. It is **never sent again** on the other connection, because it may already have run.
6. **Trackpad and sliders:** still at most one message per frame. If the previous write hasn't finished, add the movement to the next one instead of queueing it, so the pointer never lags further and further behind. 01 measured almost 2 s of lag without this. Count a write as finished when it is confirmed, with a few allowed in flight: waiting for each one gave only about 10 updates a second.
7. **Hidden app:** the link may be closed by Android. On return, reconnect as today.
8. **Version check:** a deck cached on the phone can now be older than the daemon. A `version_mismatch` over Bluetooth shows "Plug in the cable once to update the app".

## Scope Limits
- No background connection while the app is closed.
- No Bluetooth in browsers without Web Serial. The option is hidden there.

## Dependencies
- None new: Web Serial API (Android Chrome 138 or later).

## Check When Done
- [ ] All existing socket tests pass unchanged against the WebSocket transport.
- [ ] Unit tests with a fake serial port: open, send, split reads, drop, silence timeout, port released.
- [ ] `auto`: pulling the cable moves to Bluetooth, and plugging it in moves back. Each takes a few seconds and shows no error.
- [ ] Pressing a button exactly as the cable is pulled never runs the action twice.
- [ ] Set to `usb`, the app never calls `navigator.serial`.
- [ ] Buttons, status tiles, sliders, trackpad, keyboard, prompts and the builder all work over Bluetooth.
- [ ] Changing connection while Claude is "Done" plays nothing.
- [ ] An unsaved layout edit survives a change of connection.
