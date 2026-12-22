# 05 – Trackpad + keyboard

## Goal
Use the phone as a touchpad and a text keyboard for the PC.

## Implementation
1. Protocol: `input.pointer{dx, dy}`, `input.button{button: left|right|middle, state: down|up|click}`, `input.scroll{dy, dx}`, and `input.text{text}` (max 500 characters).
2. Daemon: `src/input/pointer.ts` sends relative moves with `ydotool mousemove -x dx -y dy` (or a long-lived `ydotool` process / a direct ydotoold socket client, to avoid spawning a process per event).
   - Measure the latency first. If spawning is over 10ms, write ydotoold's socket protocol directly.
   - Clamp each delta to ±200. Accept input only from authenticated sockets.
3. Deck: `tiles/trackpad/` (min size 2×2).
   - Pointer events with `touch-action: none`.
   - Acceleration curve. Tap = left click, two-finger tap = right click, two-finger drag = scroll, long-press = drag lock.
   - Deltas are coalesced per animation frame.
4. Deck: `tiles/keyboard/`. A text field that sends on Enter (through `keys.type`), plus quick keys (Esc, Tab, arrows, Ctrl+C, Backspace).

## Scope Limits
- No absolute positioning and no multi-monitor mapping.

## Dependencies
- System: `ydotool` (from 02-core-connectors/02).

## Check When Done
- [ ] Moving the cursor feels smooth: no visible lag over the USB cable, and no burst after a pause.
- [ ] Tap, right-click and scroll work.
- [ ] Text typed on the phone appears in the focused PC field.

## Notes (as built)
- **Latency measured first** (spec step 2): on this PC, starting a process from the daemon (execa) costs ~4.6 ms median / 7.2 ms p90 even for `true`, before `ydotool` connects to anything; a trackpad sends up to 60 moves a second. So input does not spawn `ydotool` per event.
- **ydotoold protocol, verified offline** against the installed ydotool 1.0.4 binaries with `objdump` (no real input was sent): `ydotool` opens `socket(AF_UNIX, SOCK_DGRAM, 0)`, connects to `$YDOTOOL_SOCKET` (else `$XDG_RUNTIME_DIR/.ydotool_socket`) and `write()`s one 24-byte `struct input_event` per datagram (timeval zeroed; u16 type, u16 code, s32 value); `ydotoold` `recv()`s exactly 24 bytes and writes them unchanged to its uinput device, whose relative axes are REL_X, REL_Y, REL_Z, REL_WHEEL, REL_HWHEEL (no hi-res wheel, so scrolling is in whole notches). Layout assumes 64-bit little-endian Linux (x86_64 / aarch64).
- **Transport:** Node has no unix *datagram* sockets (`dgram` is UDP only), so the daemon starts one long-lived helper, `python3 -I -c <fixed script> <socket path>` (python3 ships with Fedora; ~25 ms once), and writes packed events to its stdin; the helper sends each 24-byte record as its own datagram. New `exec.pipe()` (argv-only, `shell:false`, like `follow()`). The helper is started on the first event, restarted on the next event after it dies (ydotoold restarted), at most every 2 s; while ydotoold's socket is missing, events are dropped and the phone gets `error {code:'input_unavailable'}` (at most every 5 s), which the trackpad shows in its title strip for 4 s.
- **Protocol** (`packages/protocol/src/input.ts`, client → server, strict): `input.pointer {dx, dy}` (px), `input.button {button: left|right|middle, state: down|up|click}`, `input.scroll {dx, dy}` in **wheel notches**, positive dy = down (fractions add up), `input.text {text ≤500}`. Numbers are finite (zod 4) and bounded to ±10 000 only to reject nonsense; the daemon clamps. Accepted only after `hello` (Session); an unauthenticated `input.*` closes the socket 4401. Authenticated input skips the per-socket message queue (like `prompt.response`), so motion never waits behind a slow `config.put`.
- **Daemon** `src/input/`: `events.ts` (codes + encoder), `ydotoold.ts` (`YdotooldSink`, the helper), `service.ts` (`InputService`). Coalescing: deltas are clamped to ±200 px (scroll ±10 notches) per message **and** per flush, added up, and flushed at most every 8 ms (the first move after a quiet spell goes out at once); whole pixels/notches are sent and fractions carry, but are dropped after 250 ms without motion. No queue: thirty frames delivered at once after a stall still move at most 200 px. A button flushes pending motion first; `click` = press, release 15 ms later. Buttons held per socket (drag lock) are released when that socket closes, and all on shutdown. `input.text` reuses `keys.type`'s `typeText` (`ydotool type --file -`, text on stdin), one text at a time; a failure answers `error {code:'input_failed'}`.
- **Tile types:** `trackpad` (default 3×2, min 2×2; props `sensitivity` 0.25–4 = 1, `acceleration` 0–2 = 1, `naturalScroll` = true) and `keyboard` (default 3×2, min 2×1; props `quickKeys` = true, `sendEnter` = false). **`defaultEnabled: false`** for both: they drive the PC's mouse and keyboard directly, so a user opts in under Settings → Add-ons (and existing configs don't suddenly offer them).
- **Trackpad (deck)** `tiles/trackpad/`: the gesture logic is a plain class (`gestures.ts`). One finger past an 8 px slop moves the pointer with gain `1.5 × sensitivity × (1 + acceleration × boost)`, boost growing with finger speed up to 2 (so up to 3× on a flick); tap (<250 ms, no move) = left click; two-finger tap (<350 ms) = right click; two-finger drag = scroll (30 px of finger per notch; natural = content follows the fingers); long-press 500 ms without moving = drag lock (left button down, "Holding" badge, haptic), released by the next tap. Motion is sent once per `requestAnimationFrame`; buttons flush it first. Light haptic tick on every click and on drag lock. The pad has `touch-action: none` and pointer capture; **page swipe:** `PageDeck` ignores pointerdowns inside `[data-no-swipe]` (still marks the deck pressed, so auto-switch waits); **long-press edit/reorder:** the pad has no dnd-kit listeners — the title strip above it is the long-press handle to move the tile. Nothing happens in edit mode or offline, and a held button is released on unmount/offline.
- **Keyboard (deck)** `tiles/keyboard/`: a text field (`enterkeyhint=send`, no autocorrect/capitalisation) that sends on Enter through a normal `invoke` of `keys.type` (not `input.text`, so the result — e.g. "ydotoold not running" — shows on the tile; the field clears only on success), optionally followed by `keys.combo Enter`; quick keys Esc, Tab, ← ↑ ↓ →, Ctrl+C, Backspace, Enter via `keys.combo`. Quick keys `preventDefault` on mousedown so the text field keeps focus and the phone keyboard stays open. The viewport meta now has `interactive-widget=resizes-visual`: the on-screen keyboard overlays the page (the browser pans to the field) instead of shrinking the layout, so the grid keeps its exact layout.
- **Voice typing and Send (added later)** `tiles/keyboard/dictation.ts`: a mic button (only when the browser has `SpeechRecognition`/`webkitSpeechRecognition`) dictates into the text field, after any text already there; nothing is sent until Enter or the **Send** button. The language is fixed to `en-US`, not the phone's language. Sending cancels recognition, so late words don't refill the field. Speech that ends with no result and no error shows "Didn’t catch that, try again"; that is also what Android's phone-wide **Mic access** switch (quick settings) causes when off, because it silences the mic without an error. Quick keys stretch to fill the tile.
- **Deviations:** `src/input/pointer.ts` became `src/input/{events,ydotoold,service}.ts`; scroll is in notches, not pixels; the keyboard tile uses `keys.type` invokes rather than `input.text` (which exists and works, but has no reply). No absolute positioning or multi-monitor mapping (scope).

## Check When Done (as built)
- [ ] Smooth cursor, no burst after a pause (coalescing and stall clamp covered by `apps/daemon/src/input/service.test.ts`; feel needs the phone check in TESTING.md "05/05")
- [ ] Tap, right-click and scroll work (gestures: `apps/deck/src/tiles/trackpad/trackpad.test.tsx`; events and byte layout: `input/ydotoold.test.ts` incl. the real helper against a fake datagram socket; phone check pending)
- [ ] Text typed on the phone appears in the focused PC field (`tiles/keyboard/keyboard.test.tsx`; phone check pending)
