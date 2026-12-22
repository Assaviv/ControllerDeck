# 03 – Bluetooth transport on the phone

## Goal
The deck works the same over Bluetooth as over the cable, and moves between the two by itself.

## Implementation
1. **Split `DeckSocket`** (`apps/deck/src/net/socket.ts`) into the part that stays (requests, timeouts, listeners, reconnecting) and a `Transport` with `open`, `send`, `close` and events:
   - `net/wsTransport.ts`: today's WebSocket code, moved without changes in behaviour.
   - `net/serialTransport.ts`: Web Serial, with the shared `SerialLink` from [02](02-daemon-link.md).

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
6. **Trackpad and sliders:** still at most one message per frame. If the previous write hasn't finished, add the movement to the next one instead of queueing it, so the pointer never lags further and further behind. 01 measured almost 2 s of lag without this. `SerialLink.inFlight` shows when to merge.
7. **Hidden app:** the link may be closed by Android. On return, reconnect as today.
8. **Version check:** a deck cached on the phone can now be older than the daemon. A `version_mismatch` over Bluetooth shows "Plug in the cable once to update the app".

## Scope Limits
- No background connection while the app is closed.
- No Bluetooth in browsers without Web Serial. The option is hidden there.

## Dependencies
- None new: Web Serial API (Android Chrome 138 or later).

## Check When Done
- [x] All existing tests that use the socket pass, and the WebSocket path has its own tests now (it had none): retry timing, pulled cable, no Bluetooth calls. (`net/socket.test.tsx`)
- [x] Unit tests with a fake serial port: open, send, split reads, drop, silence timeout, port released. (`net/serialTransport.test.ts`)
- [ ] `auto`: pulling the cable moves to Bluetooth, and plugging it in moves back. Each takes a few seconds and shows no error. (Tested with fakes; phone check pending.)
- [ ] Pressing a button exactly as the cable is pulled never runs the action twice. (Tested with fakes; phone check pending.)
- [x] Set to `usb`, the app never calls `navigator.serial`.
- [ ] Buttons, status tiles, sliders, trackpad, keyboard, prompts and the builder all work over Bluetooth. (Phone check pending; needs 02.)
- [ ] Changing connection while Claude is "Done" plays nothing. (Status values are tested to be undefined in between; phone check pending.)
- [ ] An unsaved layout edit survives a change of connection. (Phone check pending.)

## Notes (as built)
- **Files** in `apps/deck/src/net/`: `transport.ts` (the interface), `wsTransport.ts`, `serialTransport.ts`, `connection.ts` (which connection to try, the store, the texts) and `socket.ts` (everything else, as before). `serial.fixture.ts` is the fake port for tests.
- **For 06/04:** `useConnection()` gives `mode`, `active` (`usb`, `bluetooth` or null), `granted` and `outdated`; `bluetoothSupported()`; `socket.choose()` (from a tap; false when cancelled); `socket.retryNow()`. The setting is `settings.connection`; changing it takes effect at once. There is no UI for it yet.
- **Looking for the cable** is a `HEAD /` request. The service worker answers only GET from its cache, so this always reaches the daemon or fails. A bare WebSocket would work too, but from what is known of Chrome it delays new WebSockets by seconds after repeated failures; that was not measured.
- **When it moves back to the cable:** also not while a save is on its way or a pairing code may be on its way. If the time isn't right, it looks again 5 s later.
- **A cable that neither answers nor fails** gives way to Bluetooth after 3 s, only when a PC was granted.
- **Pulled cable:** the jump to Bluetooth skips the reconnect delay only if the cable connection had been signed in. Otherwise a PC that hangs up right away would be asked in a tight loop.
- **Close codes** are not used, as for the WebSocket: after any close the deck reconnects, and the answer to `hello` (`auth.failed`) shows the pairing screen when the phone was revoked.
- **Hidden app:** the link's clock counts at most 2 s per tick, so time asleep is not taken for silence. On return it asks at once whether the PC is there, and gives up after about 7 s.
- **`open()` that hangs** is given up after 10 s, but Chrome can't cancel it: no new attempt can start until it settles. The cable still works meanwhile.
- **Choosing again** forgets the PC chosen before, so `open()` can't pick the old one.
- **Outdated app:** over Bluetooth it retries every 5 s and asks the service worker for an update each time, so plugging the cable in is enough, also when set to `bluetooth`.
- **Trackpad on a slow link:** the PC moves the pointer at most 200 px per message (05/05), so part of a very fast flick can be lost when much motion was merged.
