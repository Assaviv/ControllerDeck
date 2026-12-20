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
