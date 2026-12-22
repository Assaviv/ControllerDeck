# 07 – Sound effects

## Goal
The phone plays short sounds for what happens on the deck, alongside the vibrations:
- a press sound for buttons
- a camera shutter for a screenshot
- a chime when Claude Code is done or needs you
- an error tone when an action fails

A **Sound effects** slider in Settings sets how loud they are. There is no separate on/off switch: 0 means silent.

## Implementation
1. **Settings (per device):**
   - Add `effectsVolume: number` (0–100, default 50) to `apps/deck/src/device/settings.ts`. It is stored in `localStorage` like `vibration`, because each phone may want its own level.
   - Settings sheet: a **Sound effects** slider (0–100, step 5) with a speaker icon that shows muted at 0.
   - Releasing the slider plays the press sound at the new level as a preview.
   - The setting is independent of the vibration switch and of the voice slider in [08](08-voice-announcements.md).
2. **Audio engine:** `apps/deck/src/device/sound.ts`.
   - One shared `AudioContext` with a master `GainNode`. Gain = `(effectsVolume / 100)²`, a perceptual curve, so the low end of the slider is usable.
   - Sounds are **synthesised with Web Audio** (oscillators, noise and envelopes). There are no audio files, so there is nothing to license and nothing to download, and the PWA works offline.
   - Each sound is a function `(ctx, out) => void`, kept under ~400 ms. Error and chime use different pitches so they can be told apart without looking.
   - **Autoplay policy:** Chrome keeps an `AudioContext` suspended until the page has had a user gesture. The engine creates or resumes the context on the first `pointerdown` anywhere in the app. Until then sounds are dropped silently, never queued.
   - At `effectsVolume === 0` no context is created at all, so there is no audio-focus side effect on the phone.
   - Only one instance of each sound plays at a time. A new press restarts the press sound rather than stacking it, so a fast drumroll doesn't get louder.
3. **The sound set (v1):**

   | Sound | When | Feel |
   |---|---|---|
   | `press` | Any tile press that runs an action, the moment it is pressed (next to `haptics.tap`) | Short soft click |
   | `shutter` | `system.screenshot` succeeds (on `result ok`) instead of the generic success | Two-part camera shutter |
   | `error` | An action's `result` fails (next to `haptics.error`) | Low double buzz |
   | `claudeDone` | The Claude tile changes to done (next to `haptics.done`) | Rising two-note chime |
   | `claudeNeedsInput` | The Claude tile changes to needs-input (next to `haptics.needsInput`) | Three quick alert notes |
   | `pageTurn` | Swiping to another page, or a context rule switching the page | Very soft tick |

   - Edit mode makes no sounds: dragging tiles is quiet.
   - Claude sounds follow the same "only on change, not on reload or reconnect" rule as the Claude haptics.
4. **Per-action mapping:** `apps/deck/src/device/soundFor.ts` maps the result of an action to a sound.
   - `system.screenshot` → `shutter` on success. Every other connector plays only `press` on press, and `error` on failure.
   - It is a plain table, so later sounds (e.g. `media.control` play/pause) are a one-line addition.
5. **Wiring:**
   - `tiles/usePress.ts` calls `sound.press()` next to `haptics.tap()`, and `sound.error()` / `soundFor(result)` on the result.
   - The Claude status hook calls the Claude sounds next to its haptics. (When [08](08-voice-announcements.md) is enabled, the chime plays first and the voice follows.)
   - `Grid`/`PageDeck` calls `pageTurn` when the visible page changes.
6. **Background:** while the app is hidden (`document.visibilityState !== 'visible'`), nothing is played.

## Scope Limits
- No per-tile or per-connector custom sounds, and no sound picker in the inspector. A per-tile "sound: default / none" override is a possible follow-up.
- No user-uploaded audio files.
- Sounds play only while the app is open and on screen (a PWA cannot play reliably in the background).
- Sounds do not play on the PC.

## Dependencies
- None new: Web Audio API (Android Chrome).

## Check When Done
- [ ] Settings → **Sound effects** slider: dragging it to 0 silences every sound; releasing it at another level plays a preview at that level.
- [ ] Pressing a normal button plays the click immediately, even before the PC answers.
- [ ] The Screenshot button plays the shutter (once the PC confirms), not the generic click only.
- [ ] A failing action plays the error tone.
- [ ] Claude done → chime; Claude needs input → alert notes. Reloading the app does not replay them.
- [ ] The very first press after opening the app makes a sound (the context starts on that gesture).
- [ ] Ten fast presses don't pile up into a loud blur.
- [ ] Edit mode is silent. With the app in the background, nothing plays.
