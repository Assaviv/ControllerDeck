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
- **Schema** kept as it was (no rule `id`, no `profileId`, no `appId` field): `{match: {wmClass?, titleRegex?}, pageId}`. `wmClass` matches the window's wmClass *or* its app id without `.desktop`, case-insensitively (`code` matches `Code` and `code.desktop`). With both fields, both must match. Title patterns are JS regexes compiled with the `i` flag; the schema refuses one that does not compile (max 256 chars). The editor identifies a rule by its index, which is also its priority.
- **Matching** runs on the deck (`apps/deck/src/state/rules.ts`): `matchRule` (first match wins), `decideSwitch` (pure), `createAutoSwitch` (subscribes to the focus store). It fires only when focus *moves* to a different window (`focusMoved`), never on a title change in the same window and never on the first `context` after the app starts, so a reload keeps the page the user had. It does nothing in edit mode, while offline/stale, or when the rule's page is already shown.
- **Pages in another profile**: the profile is switched too, via `quickSave(setActiveProfile(...))`. The active profile is synced, so this moves every device to that profile, like picking a profile in Settings. The page is set first, so when two phones race and one save loses, that phone still shows the right page once the winner's config arrives.
- **Manual pause**: a swipe or a "Go to page" button pauses auto-switching for 10 s (`MANUAL_PAUSE_MS`).
- **Settings**: per-device `autoSwitch` in `device/settings.ts` (default on), toggled in Settings ("Auto-switch pages for the focused app"). Not `settings.autoSwitch` in the config, because two phones may want different behaviour.
- **Editor**: edit mode → Pages → "Rules" opens `builder/RulesSheet.tsx` (a wide sheet: fields stack in portrait, two columns in landscape/desktop). Each rule card: app field with a "Use current window" (crosshair) button, optional title pattern, target page picker grouped by profile, move up/down, delete. "Add rule for <focused app>" prefills the app and the page being edited. The card matching the focused window is outlined green. Pure edits in `builder/contextRules.ts`.
- **Not built**: `settings.returnHome` (stay on the current page when nothing matches), the "auto: VS Code" indicator (the 1 s focus popup already names the app) and an app picker list (free text + "Use current window" instead). Catastrophic regexes are not guarded beyond the 256-char cap (window titles are capped at 1024 chars).
