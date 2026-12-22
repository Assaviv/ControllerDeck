# 08 – Voice announcements

## Goal
The phone says important events out loud, so you hear them without looking. For example:
- "Claude is done in ControllerDeck."
- "Claude needs your input in ControllerDeck."
- "Screenshot saved."

A **Voice** slider in Settings sets how loud the voice is. There is no separate on/off switch: 0 means no voice.

## Implementation
1. **Settings (per device):**
   - Add `voiceVolume: number` (0–100, default 70) to `apps/deck/src/device/settings.ts`, stored in `localStorage`.
   - Settings sheet: a **Voice** slider (0–100, step 5) below **Sound effects** ([07](07-sound-effects.md)). It shows a muted icon at 0.
   - Releasing the slider speaks "Voice volume N" at the new level as a preview.
   - A **Voice** picker lists the phone's `speechSynthesis.getVoices()` for the app's language, with the default being the system default voice. It is stored as `voiceURI`, and it is hidden when the phone has no voices.
2. **Speech engine:** `apps/deck/src/device/voice.ts`, using the Web Speech API (`speechSynthesis`, `SpeechSynthesisUtterance`).
   - Volume `= voiceVolume / 100` (0–1) on the utterance. It plays on the phone's media stream, so it is relative to the phone's media volume.
   - At 0 nothing is spoken and the speech API is not touched.
   - **Queue rules:**
     - At most one announcement plays at a time.
     - A newer announcement for the same subject (e.g. the same Claude session) replaces a queued or playing older one, using `cancel()` followed by `speak()`.
     - Different subjects queue, capped at 3, and the oldest is dropped.
     - Nothing is spoken older than 30 s after its event; a late reconnect doesn't read out stale news.
   - **User activation:** Chrome needs a prior user gesture on the page before `speak()` works. The engine "unlocks" on the first `pointerdown` by speaking an empty utterance. Until then announcements are dropped, never queued.
   - Speech is spoken only while the app is visible. Hidden → dropped.
   - When an effect sound ([07](07-sound-effects.md)) belongs to the same event, the voice starts after the effect ends (~400 ms), so they don't overlap.
3. **Announcements (v1):**

   | Event | Phrase |
   |---|---|
   | Claude → done (newest session) | "Claude is done in {project}." |
   | Claude → needs input, permission | "Claude needs your permission in {project}." |
   | Claude → needs input, question | "Claude has a question in {project}." |
   | Claude → needs input, other | "Claude needs your input in {project}." |
   | Claude → stopped (Esc) | Nothing: you pressed it yourself |
   | `system.screenshot` succeeds | "Screenshot saved." |
   | An action fails | "{tile label} failed." (label only, never the error text) |

   - `{project}` is the session's project name. When it is empty the phrase ends after "Claude …" (e.g. "Claude is done.").
   - Claude announcements follow the haptics rule: only on a change, never on reload or reconnect.
   - The permission/question split uses the notification type or detail the daemon already has. If it isn't known, the generic "needs your input" phrase is used.
4. **Privacy:** announcements are spoken aloud in the room.
   - They never include the command, file path, prompt text, question text or Claude's message. They say only the event and the project name.
   - The popup ([03 follow-up](03-claude-code-hooks.md), `feat/claude-input-popup`) shows the details on screen.
5. **Phrase table:** `apps/deck/src/device/announce.ts` holds the phrases in one table (event → template), so wording changes and later translation are one place. English only in v1.
6. **Wiring:**
   - The Claude status hook calls `announce.claude(prev, next)` next to its haptics and sounds.
   - `tiles/usePress.ts` calls `announce.result(tile, result)` after the result arrives.

## Scope Limits
- No custom phrases per tile and no announcement on/off per event in v1. The single slider is the control. Per-event toggles are a possible follow-up.
- The phone's own TTS voices only (no cloud TTS, nothing sent off the phone).
- Not spoken while the app is in the background or the screen is off. Background playback is not reliable in a PWA, and keep-awake ([01/05](../01-skeleton/05-pwa-shell.md)) usually keeps the deck on screen.
- English only.

## Dependencies
- None new: Web Speech API (`speechSynthesis`, Android Chrome with the Google TTS engine).

## Notes (as built)
- **Files:** engine `apps/deck/src/device/voice.ts`, phrases and wiring rules `device/announce.ts`, settings `voiceVolume` and `voiceURI` in `device/settings.ts`, slider and picker in `ui/SettingsSheet.tsx` (the 05/07 slider is now a shared `VolumeSlider`). `App.tsx` calls `initVoice()` once and applies the settings. No daemon or protocol change.
- **Language:** "the app's language" means English here, because the phrases are English. The picker lists only English voices (`en`, `en_US`, `en-GB`…), and every utterance sets `lang` (the picked voice's, else `en-US`). Without it a phone set to Hebrew would use its Hebrew voice. "Default" is the phone's own choice for `en-US`. A stored voice the phone no longer has falls back to it.
- **Android Chrome chooses by `lang` only** (read in Chromium's `TtsPlatformImpl.java`): its list has one entry per language and country, so the picker offers accents (US, UK…), named in the phone's language. The voice within an accent is set in Android's text-to-speech settings.
- **Volume 0:** the speech API isn't touched, not even to list voices, so the picker is hidden at 0 and comes back when the slider goes up. Going to 0 stops what is playing and clears the queue.
- **Picker label:** "Voice type", as "Voice" is the slider. Picking one speaks "Voice volume N" with it.
- **Unlock:** on `pointerup`, `click` or `keydown`, not `pointerdown`: a finger's `pointerdown` is not a user activation in Chrome (see [07](07-sound-effects.md)).
- **Queue:** at most 3 wait behind the one playing. The subject is the Claude session or the tile. The same phrase for the same subject isn't started again while it waits or plays, so two Claude tiles on a page say it once, without a stutter. A replacement goes to the end of the queue.
- **Chrome quirks:** `speak()` waits 100 ms after a `cancel()`, or it can be lost. Late events of a cancelled utterance are ignored. If `end` never comes, a watchdog (5 s + 150 ms per character) cancels it and goes on.
- **30 s** counts from when the phone received the event, as the PC's clock may differ. A reconnect speaks nothing anyway: the first value is only remembered.
- **Silent centrally:** `say()` drops everything in edit mode, while the app is hidden (which also stops what is playing) and before the first gesture.
- **After the sound:** the 400 ms wait applies only when sounds are on (`sound.isOn()`); otherwise the voice starts at once.
- **Claude:** `useClaudeAlerts` calls `announce.claude(session)`; it already compares with the previous state, so `prev` isn't passed. Permission or question comes from the session's `detail.kind`; without a detail the generic phrase is used.
- **Results:** `useTilePress` (Button and Status tiles) calls `announce.result(tile, connector, ok)`. A tile without a label says "Action failed." A screenshot inside a sequence isn't announced (no shutter either).
- **Not spoken:** failures of the Keyboard tile (Send, quick keys) and of sliders. They come in bursts; the error tone, vibration and red flash (and the Keyboard tile's error text) already tell.

## Check When Done (as built)
All need the phone check in TESTING.md "05/08 Voice announcements"; what the unit tests cover (with a fake speech API) is noted (`device/voice.test.ts`, `device/soundWiring.test.tsx`, `ui/SettingsSheet.test.tsx`).
- [ ] Settings → **Voice** slider: at 0 nothing is ever spoken; releasing at another level says "Voice volume N" at that loudness. The voice picker changes the voice. (tests: API untouched at 0, utterance volume and voice)
- [ ] Claude finishes → effect chime, then "Claude is done in {project}." (tests: phrase, 400 ms wait)
- [ ] A permission prompt → "Claude needs your permission in {project}." A question → "Claude has a question in {project}." (tests: phrases)
- [ ] Pressing Esc in Claude Code says nothing. (tests: state `idle`)
- [ ] Screenshot → shutter, then "Screenshot saved." (tests: phrase, wait)
- [ ] A failing button says "{label} failed." without the error details. (tests)
- [ ] Reloading the app or reconnecting the cable doesn't replay any announcement. (tests: first value, reconnect)
- [ ] Two Claude events for the same session close together: only the newer is spoken. (tests: queued and playing)
- [ ] Sound effects at 0 and Voice at 70: no sounds, voice still speaks (the two sliders are independent). (tests: no wait without sounds)
