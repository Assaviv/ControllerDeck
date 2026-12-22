# 03 – Claude Code hooks

## Goal
The phone shows when Claude Code needs input or has finished, and vibrates, so you can walk away from the desk.

## Implementation
1. Daemon HTTP route `POST /hooks/claude`:
   - It requires the header `X-ControllerDeck-Hook: <hook token>`, a separate token generated at install and stored at `~/.config/controllerdeck/hook-token` (mode 0600).
   - The body is the hook JSON from Claude Code's stdin (`hook_event_name`, `session_id`, `cwd`, `message`).
   - Body limit 64 KB. The route is exempt from the Origin check but still requires the Host check and the token.
2. `src/status/claude.ts`: keep the status per session: `{state: working|needs-input|done, project: basename(cwd), message, at}`.
   - `Notification` → needs-input. `Stop` → done. `UserPromptSubmit` → working.
   - Emit `claude.status` (the newest session first, plus a list of sessions).
3. `scripts/hooks/claude-hook.sh` reads stdin and `curl`s the JSON to the daemon with the token: `--data-binary @-` with a 2s max time, and it always exits 0 so Claude Code is never blocked.
4. `install.sh` merges the hook entries into `~/.claude/settings.json` (back the file up first, edit it with `jq`, and run idempotently) for `Notification`, `Stop` and `UserPromptSubmit`.
5. Deck: the status tile format `claude` shows the coloured state, project and short message.
   - Haptics: needs-input → `[80, 80, 80]`, done → `[200]`, each only when the state changes.
   - Tapping it runs `window.focus-app` on the terminal.

## Scope Limits
- Read-only status. Replying to Claude from the phone is a possible follow-up through `keys.type` into the focused terminal.

## Dependencies
- System: `curl`, `jq` (install only).

## Check When Done
- [ ] Running a Claude Code task: the tile goes working → done and the phone vibrates.
- [ ] A permission prompt in Claude Code → needs-input and a vibration.
- [ ] A POST without the token → 401. With the daemon stopped, Claude Code runs normally (the hook exits 0).

## Notes (as built)
- **State key, not a message.** Instead of a separate `claude.status` message, Claude status is the state key `claude` in 05/02's subscribe/patch system (`FIXED_STATE_KEYS`), value `ClaudeValue = {sessions: ClaudeSession[]}`, newest first, at most 8 (`MAX_CLAUDE_SESSIONS`). `ClaudeSession = {sessionId, state: working|needs-input|done, project (basename of cwd), message, at (epoch ms)}`. This reuses the hub's validation, change-only patches, refcounting and the deck's visible-page-only subscriptions, and a status tile gets it as source `claude`.
- **Daemon** `src/status/claude.ts`: `ClaudeStatus` keeps the sessions whether or not anyone is subscribed (push-driven, not polled); its provider emits the current value on subscribe and every change while subscribed. One entry per session; sessions older than 24 h are dropped at the next update. Event mapping: `UserPromptSubmit` → working, `Notification` → needs-input (except `notification_type: auth_success`), `Stop` → done; other events are ignored. `message` is the notification text (trimmed, ≤500 chars) and empty otherwise; the prompt text is never stored.
- **Route** `src/hooks/claude.ts`: `POST /hooks/claude`, 64 KiB body limit. Token: `<config dir>/hook-token` (32 random bytes, base64url, mode 0600), created by the daemon on start if missing or empty (the installer doesn't need to make it). Header `X-ControllerDeck-Hook`, compared in constant time (sha256 + `timingSafeEqual`) in a route `onRequest` hook, so an unauthenticated body is never parsed. Answers: 401 `{error:'unauthorized'}`, 400 `{error:'bad_request'}` (bad JSON or no `session_id`/`hook_event_name`), 413 over 64 KiB, 204 otherwise (also for ignored events). The global Host/Origin guard is **not** relaxed for this route: curl sends no Origin, so nothing needed exempting, and a browser page with a foreign Origin still gets 403.
- **Hook script** `scripts/hooks/claude-hook.sh`: reads the token from `${XDG_CONFIG_HOME:-~/.config}/controllerdeck/hook-token`, POSTs stdin to `127.0.0.1:${CONTROLLERDECK_PORT:-7420}` with `--max-time 2`; the token goes through `curl --config` (not argv, so `ps` doesn't show it). No output, always exit 0 (no token file, no curl, daemon down).
- **Installer** `scripts/hooks/install-claude-hooks.sh [settings] [command]` (called by `install.sh`; skipped with a message when Claude Code or jq is missing): merges `{hooks:[{type:"command", command:<abs path>/claude-hook.sh}]}` into `hooks.Notification`, `hooks.Stop` and `hooks.UserPromptSubmit` with jq. An existing entry whose command ends in `/claude-hook.sh` is updated in place (a moved checkout), never duplicated; other settings and hooks are kept. Backs up to `settings.json.controllerdeck-bak.<date>.<pid>` only when the file changes; refuses a file that isn't a JSON object.
- **Deck:** status source **Claude Code** (format text only): caption = label, else the project, else "Claude"; a dot + "Working…" (sky) / "Needs input" (amber, pulsing) / "Done" (emerald); the message line under it; "No session" when the list is empty. `useClaudeHaptics` vibrates `[80,80,80]` / `200` when the newest session's (id, state) changes to needs-input / done; the first value after mount or a reconnect is only remembered. Picking Claude Code in the editor prefills the action `window.focus-app {app: 'org.gnome.Ptyxis'}` when the tile has none (an ordinary action the user can change), rather than a hidden default tap.
- **Known:** like every status tile, it only subscribes (and so only vibrates) while it is on the page shown and the app is in front.

## Check When Done (as built)
- [x] working → done with a vibration (tests: daemon `status/claude.test.ts`, `hooks/claude.test.ts` incl. a real WebSocket, `hooks/scripts.test.ts` hook → daemon end to end; deck `tiles/status/status.test.tsx` "Claude Code"; phone check in TESTING.md "05/03")
- [x] needs-input + vibration (same tests; phone check pending)
- [x] 401 without the token; the hook exits 0 with the daemon down, without curl, without a token file (tests: `hooks/claude.test.ts`, `hooks/scripts.test.ts`)

### Fix: abort and session end
- `Stop` does not fire when you press Esc. Claude Code sends `Interrupt` instead (v2.1.335+), which now maps to a fourth state, `idle` (grey "Stopped", no vibration).
- `SessionEnd` removes the session from the tile.
- Only real questions are needs-input: `permission_prompt`, `elicitation_dialog`, `elicitation_url_dialog`, `agent_needs_input`, or no `notification_type` (older Claude Code). Other notifications are ignored. `idle_prompt` (about 60 s without typing) turns a stale working/needs-input into idle, and keeps a "Done".
- `PostToolUse` / `PostToolUseFailure` turn needs-input back into working: the user answered the permission prompt or question. Without it the tile stayed on "Needs input" until the turn ended, so a second question in the same turn didn't vibrate (no state change).
- `install-claude-hooks.sh` now registers Interrupt, SessionEnd, PostToolUse and PostToolUseFailure too: rerun `scripts/install.sh`.

