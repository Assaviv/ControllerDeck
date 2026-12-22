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

## Check When Done
- [ ] Settings → **Voice** slider: at 0 nothing is ever spoken; releasing at another level says "Voice volume N" at that loudness. The voice picker changes the voice.
- [ ] Claude finishes → effect chime, then "Claude is done in {project}."
- [ ] A permission prompt → "Claude needs your permission in {project}." A question → "Claude has a question in {project}."
- [ ] Pressing Esc in Claude Code says nothing.
- [ ] Screenshot → shutter, then "Screenshot saved."
- [ ] A failing button says "{label} failed." without the error details.
- [ ] Reloading the app or reconnecting the cable doesn't replay any announcement.
- [ ] Two Claude events for the same session close together: only the newer is spoken.
- [ ] Sound effects at 0 and Voice at 70: no sounds, voice still speaks (the two sliders are independent).
