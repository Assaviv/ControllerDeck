# 09 – More about Claude Code — status

Today one tile shows whether Claude is working, waiting or done ([05/03](../05-addons/03-claude-code-hooks.md)). This feature adds what is behind that: subagents, context size, plan usage, the model, what Claude is doing now, background work and tokens. It also adds alerts, and answering permission prompts from the phone.

| # | Sub-feature | Layer | Depends on | Status | PR |
|---|---|---|---|---|---|
| 01 | [Session details](01-session-details.md) | Install + Daemon + Protocol | 05/03 | 🟨 Implemented, tests green; PC/phone check pending | `feat/claude-session-details` |
| 02 | [Plan usage](02-plan-usage.md) | Daemon + Protocol | – | 🟨 Implemented, tests green; checks by hand pending | `feat/claude-plan-usage` |
| 03 | [Tiles and detail sheet](03-tiles-and-sheet.md) | Protocol + Daemon + Deck | 01, 02 | 🟨 Implemented, tests green; phone check pending | `feat/claude-tiles` |
| 04 | [Alerts](04-alerts.md) | Deck | 01, 02 | 🟨 Implemented, tests green; phone check pending | `feat/claude-alerts` |
| 05 | [Answering from the phone](05-answer-from-phone.md) | Install + Daemon + Protocol + Deck | 01, 03 | 🟨 Implemented, tests green, tried with `claude` in a terminal; VS Code and phone check pending | `feat/claude-answers` |
| 06 | [All sessions in one list](06-session-list.md) | Daemon + Protocol + Deck | 05/03, 01 | 🟨 Implemented, tests green; phone check pending | `feat/claude-sessions` |

**01 came first** and has the subagent rule, then 02 and 03. 04 is built too, with the alerts for every session that were planned in 06, and then 06 itself. 05 started with a check of its own, whether the PC's prompt stays usable while a hook waits: it does.

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## Where the information comes from
It has to work in the VS Code extension, which is what the user runs. Checked on 2026-12-22 with extension 2.1.355 and CLI 2.1.336.

| Information | Source | Documented |
|---|---|---|
| Subagents, compaction, errors, model, effort, mode, window size, background tasks | [Hooks](https://code.claude.com/docs/en/hooks), which also run in VS Code | Yes |
| What Claude is doing now | Hooks before each tool call | Yes |
| Tokens in the context, tokens used | The session's transcript file | The file exists by design; its format is internal and can change |
| A session's title | The hooks for a name the user set; otherwise the transcript | Only the first |
| Estimated cost | The transcript's own total, when it has one | No |
| Plan limits | `claude -p "/usage"`, which returns a [structured report](https://code.claude.com/docs/en/agent-sdk/typescript#sdkusagereport) | Yes, marked experimental |

Tried on this PC: the `/usage` call takes about 3 s, uses no tokens, and returns the 5-hour and weekly limits with their reset times.

## Key decisions
- **Small tiles and one detail sheet.** Every new Claude tile opens the same sheet. A large overview tile was dropped: the list of all sessions (06) does that job.
- **One list for all sessions** (06), chosen over a tile per session. Waiting sessions come first, and every session alerts.
- **Missing is better than wrong.** If a source breaks after a Claude Code update, its field disappears; the rest goes on working. Nothing is guessed: no built-in table of window sizes or prices.
- **Only what is shown is kept.** No prompts, answers, file contents or command output leave the reader. Memory only, nothing written to disk.
- **Showing and answering are separate.** 01–04 can't change what Claude does. 05 lets a phone read the complete request from the start; answering is off until it is turned on for that phone and confirmed at the PC.

### Alternatives considered
| Option | Why not |
|---|---|
| Status line script | It has context, cost and limits ready to use, but it belongs to the terminal: the VS Code docs don't mention it. It would also take the user's one status line |
| Calling the usage service directly with Claude's login token | Undocumented, and the daemon would handle the user's login. `claude` does that itself |
| Telemetry (OpenTelemetry) to the daemon | Documented, but no plan limits or context size, and it needs an extra receiver |
| HTTP hooks straight to the daemon | Saves a process per event, but the hook token would have to be reachable from Claude Code's settings |

## Out of scope, planned for
- Typing a prompt from the phone, starting or stopping a session.
- Changing model, mode or effort from the phone.
- History and charts of usage.
- Sessions in the cloud or on another PC.
- Alerts while the app is closed.

## Branches
One branch and PR per sub-feature into `main`.
