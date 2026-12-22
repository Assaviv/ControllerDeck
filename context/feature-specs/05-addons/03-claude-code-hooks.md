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

### Follow-up: what Claude is asking (popup)
- **Tap → popup.** Tapping the Claude tile while the newest session is needs-input runs the tile's action as before (switch to the editor) **and** opens a read-only sheet (`ui/ClaudePopup.tsx`, opened through `state/claudePopup.ts`, rendered once in `App` outside the page grid so the swipe and drag handlers never see its touches). It shows the project, then the tool and its command / file / URL (monospace, scrollable) or the `AskUserQuestion` questions with their options and descriptions (a plain list, not buttons), or the notification message when there is no detail. ✕, Close, Escape or the backdrop close it; it closes by itself when that session leaves needs-input. No popup in any other state, in edit mode, or for other tiles. Answering stays on the PC.
- **New hooks** (verified against https://code.claude.com/docs/en/hooks, 2026-12):
  - `PermissionRequest` runs as Claude Code is about to show a permission dialog, with `tool_name` and `tool_input` (no `tool_use_id`; `permission_suggestions` ignored). It now sets needs-input immediately: the `permission_prompt` Notification only follows after about 6 s, so the tile and the vibration come sooner. The hook prints nothing and exits 0, which is not a decision, so the dialog is unchanged.
  - `PreToolUse` with matcher `AskUserQuestion` (registered for that tool only): `tool_input.questions[]` = `{question, header, options[{label, description}], multiSelect}` (1–4 questions). It sets needs-input, since the question is shown right away. Silent exit 0 = no decision; the normal flow continues.
  - Tool input fields used: Bash `command` + `description`; Write / Edit / MultiEdit / Read `file_path`, NotebookEdit `notebook_path`; WebFetch `url`; WebSearch `query`; Glob / Grep `pattern` (+ `path`); Agent / Task `description`. MCP and other tools: the first of `command`, `file_path`, `path`, `url`, `query`, `pattern`, else the tool name alone. `MultiEdit`, `NotebookEdit` and `Task` are older or assumed names, handled the same way.
- **Protocol:** `ClaudeSession.detail?` = `ClaudeDetail`, either `{kind:'permission', tool, summary?, description?}` or `{kind:'question', questions:[{header?, question, multiSelect, options:[{label, description?}]}]}`. Strict schema with caps in `CLAUDE_DETAIL_LIMITS`: tool 128, summary 1000, description 500, ≤4 questions, ≤6 options each, header 64, question 500, label 200, option description 500. The daemon clips to them with "…". Only what is shown is stored: never `content`, `old_string` / `new_string`, a WebFetch prompt or an Agent prompt.
- **Daemon:** `ClaudeHookBody` takes `tool_name` / `tool_input` as unknown, read defensively by `detailFor`, so an odd shape gives the tool name alone, never a 400. Detail lives only while the state is needs-input: a later Notification for the same prompt keeps it (and updates the message), and any other state drops it (PostToolUse → working, Stop, Interrupt…). When the hook sends no message, the tile line reads "Claude needs your permission to use <tool>", or the first question.
- **Installer:** adds `PermissionRequest` and `{matcher:"AskUserQuestion"}` under `PreToolUse`. Reruns are still idempotent: an existing entry of ours (command ending in `/claude-hook.sh`) gets its command **and** matcher updated in place, and the user's own PreToolUse entries are kept. **Rerun `scripts/install.sh`** and restart Claude Code sessions.
- **Known** (until [09/01](../09-claude/01-session-details.md), which raised the limit to 1 MiB and added more hooks): the hook route's 64 KiB body limit drops a PermissionRequest for a very large Write (the content is in the hook JSON). Then the tile turns amber only with the Notification about 6 s later and shows its message, without detail. A PermissionRequest that Claude Code auto-denies without a dialog (a call that can't prompt) would also show needs-input until the next event.

