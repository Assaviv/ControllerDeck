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
