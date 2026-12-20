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
- [ ] Focusing VS Code switches the phone to the configured page within 300ms.
- [ ] A manual swipe is respected for 10s.
- [ ] A titleRegex that is invalid or too long is rejected on save.
