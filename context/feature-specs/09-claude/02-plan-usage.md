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
   - Started with fixed arguments, `shell: false`, stdin closed, 20 s timeout, in an empty private folder, and without the `CLAUDECODE` variables of a session it may have been started from.
   - `claude` is found as in `claude/open.connector.ts`. If only the VS Code extension is installed, the tile says "Needs the Claude Code command line".
2. **Value**, state key `claude.usage`: `{ at, limits: [{ kind, group, percent, resetsAt, label?, severity, active }], credits? }`.
   - Rows are taken as they come. New kinds are shown with their own label, because the plan decides which limits exist. The names we know: `session` = "5 hours", `weekly_all` = "Week".
   - `credits` only when usage credits are switched on.
   - The report's `session` part is about the call itself, so it isn't used.
3. **When to ask:**
   - Only while a phone shows it, or has limit alerts on ([04](04-alerts.md)).
   - Every 5 minutes while a session is active, every 30 minutes otherwise, and once shortly after a turn ends. Never more often than once a minute, however many phones or tiles ask.
   - Also right after a limit's reset time.
   - On failure: wait 5, 15, then 60 minutes. Keep the last value with its time.
4. **States the tile can show:** a value; an old value ("from 14:20") when it is over an hour old; "Not signed in"; "No plan limits" for API-key accounts, where the report has none; "Not available" when the report can't be read.
5. **The format is experimental.** Check it with zod in this one file, and ignore unknown fields. If `usage_report` is missing, don't read the numbers out of the text.

## Scope Limits
- The daemon never reads Claude's login files and never calls Anthropic itself.
- No forecast ("full in 2 hours") in this version.
- No buying or switching on of usage credits.

## Dependencies
- Claude Code command line, signed in with a Claude plan. 2.1.336 was tried; the docs name Agent SDK 0.3.273 as the first version with the report.

## Privacy
The report says how much the user works with Claude. It goes only to paired phones, isn't logged, and isn't written to disk. Account names or e-mail addresses in the output are not read.

## Check When Done
- [ ] Tests with recorded output: normal, without a report, unknown kinds, broken JSON, timeout, not signed in.
- [ ] Ten tiles on two phones cause one call.
- [ ] With no phone connected, `claude` is never started.
- [ ] The numbers match `/usage` in VS Code at the same moment.
- [ ] No extra session on the phone or in Claude Code's session list after a day of use.
- [ ] After several hours of asking, the numbers show that asking doesn't use up the plan.
