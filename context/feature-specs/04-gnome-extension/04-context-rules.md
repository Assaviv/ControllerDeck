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
- [x] A manual swipe is respected for a while (10 s as specced, 2 s since the fallback follow-up). (Unit test `state/rules.test.ts`.)
- [x] A titleRegex that is invalid or too long is rejected on save. (Schema refine + `config.test.ts`; the editor flags it inline.)

## Notes (as built)
- **Schema** kept as it was (no rule `id`, no `profileId`, no `appId` field): `{match: {wmClass?, titleRegex?}, pageId}`. `wmClass` matches the window's wmClass *or* its app id without `.desktop`, case-insensitively (`code` matches `Code` and `code.desktop`). With both fields, both must match. Title patterns are JS regexes compiled with the `i` flag; the schema refuses one that does not compile (max 256 chars) and the obviously catastrophic ones (`titleRegexProblem` in the protocol: a repeated group containing a repeat like `(a+)+`, `(.*)*`, and back-references); the rule card shows the reason. The deck matches only a title's first 256 characters. Rule order is priority; the editor keeps client-side keys per rule so cards keep their state when rules move.
- **Matching** runs on the deck (`apps/deck/src/state/rules.ts`): `matchRule` (first match wins), `decideSwitch` (pure), `createAutoSwitch` (subscribes to the focus store). It fires only when focus *moves* to a different window (`focusMoved`), never on a title change in the same window and never on the first `context` after the app starts, so a reload keeps the page the user had. It does nothing in edit mode, while offline/stale, or when the rule's page is already shown.
- **One profile at a time** (changed 2026-12-22, at the user's request): only rules for pages of the profile the phone shows count, so focus never moves a phone to another profile. The Rules sheet lists and offers only the edited profile's rules and pages. `contextRules` stays one list; a rule belongs to the profile that has its page (`rulesOf` in `state/rules.ts`). Duplicating a profile copies its rules and fallback. Before, a rule could switch the profile too.
- **Not while touching**: no switch while a finger is on the deck (`isDeckPressed`: tap, swipe) or a tile is being dragged (`isTileDragging`; the flag is cleared if the grid unmounts mid-drag). The focus store forgets the context on disconnect, so the first context after reconnecting is not a focus change.
- **Manual pause**: a swipe, a "Go to page" button or picking a profile in Settings pauses auto-switching for 2 s (`MANUAL_PAUSE_MS`; 10 s at first, too long in practice), only when the page/profile actually changed.
- **Settings**: per-device `autoSwitch` in `device/settings.ts` (default on), toggled in Settings ("Auto-switch pages for the focused app"). Not `settings.autoSwitch` in the config, because two phones may want different behaviour.
- **Editor**: edit mode → Pages → "Rules" opens `builder/RulesSheet.tsx` (a wide sheet: fields stack in portrait, two columns in landscape/desktop). Its title bar (✕) and footer ("Changes are kept in this edit. Tap Save in the edit bar…" + **Done**) stay pinned while the rules scroll, like every `Sheet` (Escape and the backdrop close too). Each rule card: app field with a "Use current window" (crosshair) button, optional title pattern, target page picker grouped by profile, move up/down, delete. "Add rule for <focused app>" prefills the app and the page being edited. The card matching the focused window is outlined green. Pure edits in `builder/contextRules.ts`.
- **Not built**: an app picker list (free text + "Use current window" instead). The regex guard is a shape check, not a full ReDoS proof (e.g. overlapping alternations like `(a|aa)+` pass); the 256-character title cap bounds what slips through.

### Follow-up: "when no rule matches", settle delay, auto mark
- **Config** `contextFallback?: {mode: 'back' | 'page' | 'stay', pageId?}` (top level, synced to every phone). Absent = `back` (`fallbackOf` in `state/rules.ts`), so older live configs keep working. The schema refine requires an existing `pageId` for `page`; `setFallback` (builder/contextRules.ts) drops `pageId` for the other modes. Deleting the fallback page (or its profile) resets the field (`dropRulesFor` in builder/pages.ts). Replaces the old `settings.returnHome` idea.
- **Modes** (rules always win; all switching stays local to the phone):
  - `back` (default): focus moving to a window no rule matches returns to the page (and profile) the phone showed *before a rule switched it*, but only while the deck still shows the page that rule chose. The deck keeps a return point `{origin, at}` (`ReturnPoint`). **Chained rules** (Essentials → Spotify: Media → Slack: Chat → VS Code) return to Essentials, the page from before the *first* automatic switch: that was the user's own choice, Media was only a stop on the way. Any manual navigation forgets the return point, and so does a rule-less switch.
  - `page`: any window without a rule shows that page (of the same profile).
  - Each profile has its own: `Profile.contextFallback`. Absent = the config-wide field, unless that shows another profile's page; then `back`.
  - `stay`: the old behaviour.
- **Same app is not a focus change for the fallback**: `focusMoved` compares window ids (a dialog has its own id), so `decideSwitch` only applies the fallback when the *app* changed (`sameApp`: wmClass / app id keys). Rules are still evaluated for another window of the same app (a title-pattern rule can tell two Firefox windows apart). The daemon already drops id-only changes (`ContextStore.sameApp`).
- **No window** (Activities overview, desktop, nothing focused: the extension sends `window: null`, the daemon forwards it) is ignored: it never triggers a rule or the fallback, and the next window is compared with the last *real* one, so VS Code → overview → VS Code does nothing.
- **Settle delay**: a focus change is acted on after `SETTLE_MS` = 300 ms, on the newest window then (Alt+Tab past Spotify doesn't flash Media). The pending switch is cancelled by edit mode, by a stale/disconnected connection (the focus store reset), and by any navigation not made by auto-switch (`createAutoSwitch` watches the nav store). Timers are plain `setTimeout` / `clearTimeout` calls (an injected `timers.set = setTimeout` once threw "Illegal invocation" in Chrome); tests use `vi.useFakeTimers`.
- **"auto" mark** (`ui/AutoMark.tsx`): a faint wand + app name beside the page dots while the page on screen is the one a rule or the fallback chose (`autoSwitch.mark` store). Gone after a manual navigation; edit mode doesn't render the deck, so it never shows there. `aria-label` "Page switched automatically for <app>".
- **Settings → "Add rule for this window"** (in the focused-window block): enters edit mode, adds a rule for the focused app (`ruleForWindow`, appKeyOf) showing the current page, and opens the Rules sheet with that card scrolled to and its page picker focused (`EditableDeck openRules`). Hidden when editing isn't possible (offline, stale, pairing) or the window has no app id. Discard drops the rule like any edit.
- **Rules sheet**: "When no rule matches: Go back / Go to page [picker] / Stay" at the bottom, with a one-line explanation per mode; edits the draft like the rules.
