# 04 – Sliders / dials

## Goal
Continuous controls for volume, brightness, scroll and media seek.

## Implementation
1. Protocol: `slider.set{tileId, value: 0–1}`, sent at most once per animation frame while dragging, plus a final value on release.
2. Slider-capable connectors declare `continuous: {get(): Promise<number>, set(v)}`. Built-in ones: `audio.volume`, `system.brightness`, `media.seek` (MPRIS position), and `scroll` (relative, through ydotool wheel events, a spring-back control).
3. Daemon: one pending value per tile; the latest value wins while a `set` is still in flight.
4. Deck: `tiles/slider/`.
   - Props: `{ target: enum, orientation: vertical|horizontal, style: bar|dial }`.
   - It shows the current value from the matching `state` key (e.g. `volume`).
   - A light vibration tick every 10%.

## Scope Limits
- Only the listed targets.

## Dependencies
- None new.

## Check When Done
- [ ] Dragging the volume slider changes the PC volume smoothly, with no backlog after a fast drag.
- [ ] The slider reflects volume changes made on the PC.

## Notes (as built)
- **Contract** `packages/protocol/src/slider.ts`: `slider.set{tileId, value 0..1}` (C→S, strict: no target from the phone) and `slider.error{tileId, error}` (S→C). `SliderProps = {target: volume|brightness|seek|scroll (default volume), orientation: vertical|horizontal (default vertical), style: bar|dial (default bar)}`, strict. New `slider` entry in `TILE_TYPES`, **`defaultEnabled: true`**: it needs nothing installed beyond what the Volume button already uses, does nothing until a tile is placed, and the daemon only ever acts on saved slider tiles.
- **Security:** like an invoke by tileId, the daemon looks the tile up in its own config (`ConfigStore.findTile`) and refuses with `slider.error`: `unknown_tile`, `not_a_slider` (e.g. a button's id), `addon_off` (Slider switched off in Settings → Add-ons), `invalid_props`. Only authenticated sockets may send it (else 4401).
- **Deviation: no per-connector `continuous: {get, set}`.** The connector registry stays action-only; the four setters live in `apps/daemon/src/sliders/targets.ts` and the "get" half is the status hub (below), which already polls only while something is on screen.
  - volume: `wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ N%` — value 1 = 100%, never a boost. Mute is left alone.
  - brightness: `brightnessctl -q -c backlight set N%`, **never below 1%** (0% turns many laptop backlights off). Non-zero exit → "brightness is not supported on this display".
  - seek: `playerctl metadata mpris:length`, then `playerctl position <sec>` scaled by the length. No length (a stream) / no player → a readable error.
  - scroll: relative spring-back. 0.5 = still; the pull from the centre sets a speed (8% dead zone, 2→25 wheel clicks/s, squared for fine control), and a 50ms timer sends `ydotool mousemove --wheel -x 0 -y ±N` (horizontal orientation: `-x ±N -y 0`) through the existing `runYdotool` (ydotoold check, `YDOTOOL_SOCKET`). Stops when the value returns to the centre (the deck sends 0.5 on release), on socket close, and when no update came for 1.5s — the deck re-sends the held value every `SCROLL_KEEPALIVE_MS` = 500ms, so a phone that vanishes from the Wi-Fi without closing its socket can't leave the PC scrolling. A wheel call still running holds the next one (clicks accumulate, no pile-up).
- **Coalescing** (`sliders/service.ts`): one lane per tile; a value arriving while a set runs replaces the waiting one (latest wins), so a fast drag runs at most the current command plus one more. When a lane drains the daemon asks the status hub to re-read that key at once (`StatusHub.refresh` → the poll provider's `refresh`). `slider.set` bypasses the invoke token bucket (the lanes bound the work) and is not logged per frame. `slider.error` is sent at most once per tile per second.
- **State keys** (`FIXED_STATE_KEYS`): reuses `volume`; adds `system.brightness` (`{percent 0..100} | null`, `brightnessctl -m -c backlight info` every 2s; null = no backlight or no brightnessctl, which is then not polled again) and `media.position` (`{positionSec, lengthSec} | null`, `playerctl metadata --format '{{position}}\t{{mpris:length}}'` every 1s; null = no player; `lengthSec` 0 = unknown length). Both run only while a slider for them is on the shown page.
- **Deck** `apps/deck/src/tiles/slider/` (default 1×2, min 1×1, no action): the track is pointer-driven with pointer capture and `touch-action: none`. Drags are **relative** (a tap never jumps the volume): bar = distance along the track (up/right raise it); dial = the finger's angle change around the centre over a 270° arc. Sends at most once per `requestAnimationFrame` (the latest value, skipped if unchanged) plus the final value on release (scroll: 0.5). While dragging, and for 1.5s after release, the thumb shows the dragged value and ignores incoming state; then it follows the PC again. Vibration tick (`haptics.detent`, 6ms) on each 10% band change, through the existing vibration setting. `slider.error` for the tile → error vibration + red flash. Inactive in edit mode (`isEditing()`) and when disabled (offline).
- **Swipe conflict:** the track carries `data-no-swipe` (`ui/gestures.ts`); `PageDeck`'s pointerdown still marks the deck pressed (auto-switch waits) but doesn't start a swipe for a gesture that begins inside it. The slider's own pointer capture/release fires `lostpointercapture` on the track, which PageDeck already ignores (it only reacts when `e.target === ref.current`). A long-press (400 ms held still) anywhere on the tile picks it up for reordering, like every other tile; the slider drag is dropped then, and a value it already sent is put back. Moving right away slides. (Until the 03 phone test only the caption picked the tile up.)
- **Known / to confirm on the phone:** ydotool's wheel sign (positive = up/right is assumed); a muted PC stays muted while the volume slider moves; the inspector preview shows a neutral half-full track.

## Check When Done (as built)
- [x] Coalescing, no backlog (tests: `apps/daemon/src/sliders/sliders.test.ts` "latest wins…"; phone check in TESTING.md "05/04 Sliders")
- [x] Reflects PC changes (tests: deck `tiles/slider/slider.test.tsx` "ignores the PC's values while dragging…"; phone check pending)
