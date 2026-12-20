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
