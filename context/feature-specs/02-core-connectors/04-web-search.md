# 04 – Web search + prompt-on-phone

## Goal
Search tiles (Google, GitHub, docs, YouTube…) take the query either from the tile config or from a text prompt on the phone when pressed.

## Implementation
1. Protocol: `prompt.request{promptId, title, placeholder}` (S→C) and `prompt.response{promptId, text|null}` (C→S).
2. Daemon: `ctx.promptOnPhone(title)` sends the request to the socket that invoked, and waits up to 60s. Cancel → the connector ends with `ok:false, error:'cancelled'`, with no error vibration.
3. Deck: a `PromptSheet` component, a bottom sheet with autofocus, the phone keyboard, and Enter to send.
4. `web.search`: params `{ engine: enum[google, github, stackoverflow, youtube, mdn, npm], query?: string }`. Each engine has a URL template defined in code; the query is `encodeURIComponent`-ed, and the result goes to `ctx.open`.
5. `web.open` stays as it is (http/https only).

## Scope Limits
- No custom engines with user templates. They can be added later as a validated `https://…{q}` template field.

## Dependencies
- None new.

## Check When Done
- [ ] A "Google" tile with no query opens the prompt. Typing "fastify websocket" opens the results on the PC. (Covered by a server test with `gio` mocked; manual phone check pending.)
- [x] A query containing `&`, `#` or Hebrew text arrives encoded correctly. (Unit + real-WebSocket tests; still worth a look on the phone.)
- [ ] Cancelling the prompt does nothing on the PC. (Covered by tests: `cancelled` result, no `gio` call; manual phone check pending.)
