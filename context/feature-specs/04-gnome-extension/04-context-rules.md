# 04 – Context rules (auto page switch)

## Goal
The deck shows the right page for the focused app. For example, VS Code focused → the "Dev" page, browser focused → the "Web" page.

## Implementation
1. Config (`packages/protocol/src/config.ts`): `ContextRule {id, match: {appId?: string, wmClass?: string, titleRegex?: string (max 200, compiled safely)}, pageId, profileId?}`. `settings.autoSwitch: boolean`.
2. Rules are evaluated on the deck (client side) when a `context` message arrives: the first match wins. When nothing matches, the deck stays on the current page, or returns to the "home page" if `settings.returnHome` is set.
   - Manual navigation pauses auto-switch for 10s, so the deck doesn't fight the user.
3. Builder: a "Context rules" screen. Add a rule by picking the app (app picker) or "use current window" (fills in from the latest `context`), then pick the target page. Rules can be reordered.
4. A small indicator in deck mode shows "auto: VS Code".

## Scope Limits
- Rules switch pages only. They don't change tile behaviour.

## Dependencies
- None new.

## Check When Done
- [ ] Focusing VS Code switches the phone to the configured page within 300ms. (Phone check pending; the switch is synchronous on the `context` message.)
- [x] A manual swipe is respected for 10s. (Unit test `state/rules.test.ts`.)
- [x] A titleRegex that is invalid or too long is rejected on save. (Schema refine + `config.test.ts`; the editor flags it inline.)

## Notes (as built)
- **Schema** kept as it was (no rule `id`, no `profileId`, no `appId` field): `{match: {wmClass?, titleRegex?}, pageId}`. `wmClass` matches the window's wmClass *or* its app id without `.desktop`, case-insensitively (`code` matches `Code` and `code.desktop`). With both fields, both must match. Title patterns are JS regexes compiled with the `i` flag; the schema refuses one that does not compile (max 256 chars) and the obviously catastrophic ones (`titleRegexProblem` in the protocol: a repeated group containing a repeat like `(a+)+`, `(.*)*`, and back-references); the rule card shows the reason. The deck matches only a title's first 256 characters. Rule order is priority; the editor keeps client-side keys per rule so cards keep their state when rules move.
- **Matching** runs on the deck (`apps/deck/src/state/rules.ts`): `matchRule` (first match wins), `decideSwitch` (pure), `createAutoSwitch` (subscribes to the focus store). It fires only when focus *moves* to a different window (`focusMoved`), never on a title change in the same window and never on the first `context` after the app starts, so a reload keeps the page the user had. It does nothing in edit mode, while offline/stale, or when the rule's page is already shown.
- **Pages in another profile**: this device's profile is switched too. Since 03/06's follow-up the shown profile is per phone (`state/nav.ts`), so auto-switch only changes local state: no config write, nothing for other devices, no race with a reorder being saved. (Previously it saved `activeProfileId` through `quickSave`, which moved every device and could be dropped while another save was in flight.)
- **Not while touching**: no switch while a finger is on the deck (`isDeckPressed`: tap, swipe) or a tile is being dragged (`isTileDragging`; the flag is cleared if the grid unmounts mid-drag). The focus store forgets the context on disconnect, so the first context after reconnecting is not a focus change.
- **Manual pause**: a swipe, a "Go to page" button or picking a profile in Settings pauses auto-switching for 10 s (`MANUAL_PAUSE_MS`), only when the page/profile actually changed.
- **Settings**: per-device `autoSwitch` in `device/settings.ts` (default on), toggled in Settings ("Auto-switch pages for the focused app"). Not `settings.autoSwitch` in the config, because two phones may want different behaviour.
- **Editor**: edit mode → Pages → "Rules" opens `builder/RulesSheet.tsx` (a wide sheet: fields stack in portrait, two columns in landscape/desktop). Its title bar (✕) and footer ("Changes are kept in this edit. Tap Save in the edit bar…" + **Done**) stay pinned while the rules scroll, like every `Sheet` (Escape and the backdrop close too). Each rule card: app field with a "Use current window" (crosshair) button, optional title pattern, target page picker grouped by profile, move up/down, delete. "Add rule for <focused app>" prefills the app and the page being edited. The card matching the focused window is outlined green. Pure edits in `builder/contextRules.ts`.
- **Not built**: `settings.returnHome` (stay on the current page when nothing matches), the "auto: VS Code" indicator (the 1 s focus popup already names the app) and an app picker list (free text + "Use current window" instead). The regex guard is a shape check, not a full ReDoS proof (e.g. overlapping alternations like `(a|aa)+` pass); the 256-character title cap bounds what slips through.
