# 02 – Plan usage

## Goal
The phone shows how much of the 5-hour and weekly plan limits is used, and when they reset.

## Implementation
1. **Source** (`status/claudeUsage.ts`): run Claude Code's own `/usage` and read its structured report:
   ```
   claude -p "/usage" --output-format stream-json --verbose --setting-sources ""
          --strict-mcp-config --no-session-persistence --settings '{"disableAllHooks":true}'
   ```
   - Tried on this PC on 2026-12-22: 3.2 s, no tokens used, `usage_report.rate_limits.limits` with the rows `session` and `weekly_all`.
   - The options matter. Without `disableAllHooks`, every call would appear on the phone as a new Claude session. Without `--no-session-persistence`, it would fill the user's session list.
   - Started with fixed arguments, `shell: false`, stdin closed, 20 s timeout, in an empty private folder, and without the `CLAUDE…` variables of a session it may have been started from. Those that say how Claude signs in stay (`CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_OAUTH_…`, `CLAUDE_CODE_USE_…`).
   - `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` is set. Without it, a call makes an empty `memory` folder for its working folder under `~/.claude/projects`.
   - `claude` is found as in `claude/open.connector.ts`. If only the VS Code extension is installed, the tile says "Needs the Claude Code command line".
2. **Value**, state key `claude.usage`, always with a `state`:
   - `{ state: "ok", at, limits: [{ kind, group, percent, resetsAt?, label?, severity, active }], credits? }`
   - `{ state: "signed-out" | "no-limits" | "unavailable" | "no-cli", at }`
   - Rows are taken as they come. New kinds are shown with their own label, because the plan decides which limits exist. The names we know: `session` = "5 hours", `weekly_all` = "Week".
   - `credits: { used?, limit?, percent?, currency? }` only when usage credits are switched on. Amounts are in the smallest unit (cents).
   - The report's `session` part is about the call itself, so it isn't used.
3. **When to ask:**
   - Only while a phone shows it, or has limit alerts on ([04](04-alerts.md)).
   - Every 5 minutes while a session is active, every 30 minutes otherwise, and once shortly after a turn ends. Never more often than once a minute, however many phones or tiles ask.
   - Also right after a limit's reset time.
   - On failure: wait 5, 15, then 60 minutes. Keep the last value with its time.
4. **States the tile can show:** a value; an old value ("from 14:20") when it is over an hour old; "Not signed in"; "No plan limits" for API-key accounts, which get no report; "Not available" when the report can't be read.
5. **The format is experimental.** Check it with zod in this one file, and ignore unknown fields. If `usage_report` is missing, don't read the numbers out of the text.
   - A missing report has three causes: not signed in, an account without a plan, or an old Claude Code. Only then `claude auth status --json` is asked, and only `loggedIn` and `authMethod` are read.
   - `limits: null` means "can't be fetched right now", so it is a failure. An empty list means "no limits".

## Scope Limits
- The daemon never reads Claude's login files and never calls Anthropic itself.
- No forecast ("full in 2 hours") in this version.
- No buying or switching on of usage credits.

## Dependencies
- Claude Code command line, signed in with a Claude plan. 2.1.336 was tried; the docs name Agent SDK 0.3.273 as the first version with the report.

## Privacy
The report says how much the user works with Claude. It goes only to paired phones, isn't logged, and isn't written to disk. Account names or e-mail addresses in the output are not read. `claude auth status` prints them; they are dropped when the two fields are taken.

## Check When Done
- [x] Tests with recorded output: normal, without a report, unknown kinds, broken JSON, timeout, not signed in.
- [x] Ten tiles on two phones cause one call. (Tests.)
- [x] With no phone connected, `claude` is never started. (Tests.)
- [ ] The numbers match `/usage` in VS Code at the same moment.
- [ ] No extra session on the phone or in Claude Code's session list after a day of use.
- [ ] After several hours of asking, the numbers show that asking doesn't use up the plan.

## Notes (as built)
- **Files:** `status/claudeUsage.ts` (the format, and when to ask), `capture()` in `exec.ts` (a call that ends together with its children), `ClaudeStatus.isActive()` and `onTurn` in `status/claude.ts` (session activity). The working folder is `claude-usage` in the daemon's config folder.
- **Active** = a session is working, needs input or works in the background, and was heard from in the last hour.
- **After a turn** it asks 5 s later, after a reset 10 s later. Both wait for the one-minute gap. A turn that ends doesn't shorten the wait after a failure.
- **Not signed in, no limits and no command line are answers, not failures:** it asks again after the normal time. A newly installed `claude` is noticed without a restart.
- **When the last phone leaves,** a running call may finish, and its value is kept in memory for the next phone. Nothing new is started.
- **After a failure** the last `ok` value stays, with its old `at`. The phone doesn't get a message about the failure.
- **Reset times are rounded to the minute,** so that a window keeps one time (04 identifies an alert by it).

### Verified (2026-12-22, CLI 2.1.336)
- A daemon of its own on another port, one subscriber, the real `claude`: the value came after 2.7 s. No process was left, nothing new under `~/.claude/projects`, nothing of the report in the log at its most detailed level.
- Not signed in, tried with an empty Claude config folder: no report, and `claude auth status` says `loggedIn: false`.

### Not verified
- An API-key account, usage credits, limits per model, and an expired login. They follow the format in Claude Code itself, and are tested with made-up data.

### To know, for 03 and 04
- A kept value can hold a limit whose `resetsAt` has passed. Its percentage is then too high.
- Several rows can have the same `kind` (one per model), so `kind` + `label` identifies a row. `percent` can be over 100, and `limits` can be empty when there are only credits.
- A daemon from before 09/02 closes the connection when a phone subscribes to this key. So 03 needs the daemon restarted before the new deck loads.
