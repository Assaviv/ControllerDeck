# 01 – Session details

## Goal
The daemon knows, for every running Claude Code session: its subagents, how full the context is, the model and mode, what it is doing now, what still runs in the background, and the tokens used.

## Implementation
1. **New hooks** (`scripts/hooks/install-claude-hooks.sh`), added like the present ones: backed up, never twice, other hooks kept.

   | Event | Gives |
   |---|---|
   | `SessionStart` | A new or resumed session, sometimes the model |
   | `SubagentStart`, `SubagentStop` | A subagent (`agent_id`, `agent_type`) starts and ends |
   | `PreToolUse` for all tools | What Claude is doing now |
   | `PreCompact`, `PostCompact` | Compaction runs, and is done |
   | `StopFailure` | The turn ended with an error (`rate_limit`, `server_error`, …) |
   | `PostModelSwitch` | The new model |

   - `PreToolUse` runs before every tool call, so it must not slow Claude down: it is registered with `async: true`. The entry for `AskUserQuestion` stays as it is.
   - Async hooks can arrive in the wrong order. The script adds the time it started as a header; the daemon ignores an activity that is older than the last event of that session.
2. **Body limit:** 64 KiB drops events for large files today ("Known" in 05/03). Raise it to 1 MiB. The token is still checked before the body is read.
3. **Whose event is it?** (The main rule is built in [06](06-session-list.md); the subagent's own permission requests are added here.) Events inside a subagent carry the session's id plus `agent_id`. They must not change the main session's state. Today a subagent's `PostToolUse` turns "Needs input" back into "Working" while a question is still open.
   - A permission request from a subagent does set "Needs input", with the subagent's type. Only an event with the same `agent_id` clears it.
4. **"Done" while work goes on:** `Stop` lists `background_tasks` and `session_crons`. If a task is running, the state is a new one, `background` ("Working in the background"), instead of `done`. Scheduled wake-ups alone keep "Done", with the next one shown.
5. **Subagents:** `{ id, type, description?, state: running|done, startedAt, endedAt? }`.
   - The description comes from the `Agent` call (`PreToolUse`). That event has no `agent_id`, so calls and starts of the same type are paired in order. `background_tasks` corrects it where it has the same subagent.
   - `SubagentStop` with an empty `agent_type`, or for an id that never started, is one of Claude Code's own helpers: ignore it.
   - A subagent can be resumed: the same id starts again.
   - Missing ends: all go at `SessionEnd`. A subagent without any event for 30 minutes is shown as "no news" and dropped after 2 hours.
   - The built-in `web-fetch` agent sends no such events, so it isn't counted.
   - Keep every running one, up to 16, and the last 8 finished.
6. **Activity:** `{ tool, text, since }`, for example "Running: Run the tests", "Editing Grid.tsx", "Searching the web". Uses the same rules as the permission popup (`permissionSummary`), with two differences: for Bash only its `description`, never the command, and for files only the name without folders. Cleared when the turn ends. `turnStartedAt` is set by `UserPromptSubmit`.
7. **Model, effort, mode:** from any event of the main session that has them. The model is shown by a readable name made from its id; an unknown id is shown as it is.
8. **Context and tokens** (`status/claudeTranscript.ts`, the only file that knows the transcript's format):
   - The path comes from the hook's `transcript_path`. Accept it only if it really lies in Claude's `projects` folder (after following links), ends in `.jsonl` and is a normal file.
   - Read at `Stop`, `SubagentStop`, `PostToolUse` and `PostCompact`, at most every 2 s per session. Only the part added since the last read; the first time, the last 1 MiB. These files get large (22 MB for this project).
   - Context = input + cache read + cache write tokens of the main conversation's last answer. Lines of subagents and error messages are skipped.
   - Window size = `context_window.context_window_size` from the hooks (Claude Code 2.1.345 or newer). Without it, show tokens and no percentage.
   - After `PostCompact` the size is unknown until the next answer: show "Compacted".
   - Claude Code may compact before the window is full, so 100% may never be reached. Its own indicator can use another base; compare the two on the real PC and write down the difference.
   - Tokens used: added up per answer. One answer can take several lines, so count each message id once. For a session that was already long at the first read, the total starts then, and is marked "since …".
   - Cost: only the total that Claude Code itself writes into the file, if present. No own price list.
   - Each line is parsed, the numbers are taken, and the rest is dropped at once. Never log a line, not even one that can't be read.
9. **Protocol** (`packages/protocol/src/status.ts`): `ClaudeSession` gets optional `subagents`, `context`, `activity`, `model`, `effort`, `mode`, `background`, `tokens`, `error`, all strict and with limits. `CLAUDE_STATES` gets `background` and `error`.
10. **Rate:** at most two updates per second to the phone. State changes go out at once.

## Scope Limits
- Read-only. The hooks print nothing and always exit 0, so they never decide anything.
- No reading of transcripts that no hook named, and no list of old sessions.

## Dependencies
- Claude Code 2.1.345 or newer for the percentage; the rest works with older versions.
- `scripts/install.sh` has to be run again, and running sessions restarted.
- An older deck refuses the new fields. Update it over the cable first.

## Check When Done
- [ ] Tests with recorded hook events (texts replaced): two subagents at once, one resumed, one that never ends, one of Claude Code's own helpers.
- [ ] A question in the main session stays "Needs input" while a subagent goes on working.
- [ ] A turn that ends with a running background task shows "Working in the background"; "Done" comes when it is really finished.
- [ ] Transcript tests: half a line at the end, an unknown format, a file that got shorter, a link that leads outside, 50 MB. Never slower than 50 ms for one read after the first.
- [ ] With the transcript unreadable, everything else still works.
- [ ] On the real PC, in VS Code: the context is within 3 points of what the extension shows, or the reason for the difference is written here.
- [ ] 200 tool calls with and without the new hook: no measurable difference in Claude's speed.
- [ ] No prompt, answer, command or file content in the daemon's log or in messages to the phone.
