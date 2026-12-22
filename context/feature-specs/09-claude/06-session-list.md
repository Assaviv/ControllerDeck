# 06 – All sessions in one list

## Goal
One tile shows the status of every running Claude Code session on this PC: which ones wait for the user, which are working and which are done. Every session alerts, not only the newest.

Today the daemon keeps up to 8 sessions, but the tile and the alerts use only the newest. When session A waits for an answer and session B starts working, A's "Needs input" disappears from the deck.

```
+--------------------------------+
| Claude sessions              3 |
| (!) Phone controller           |
|     Needs input        2 min   |
| (~) Fix login bug              |
|     Working            5 min   |
| (v) Collections API            |
|     Done              12 min   |
+--------------------------------+
```

## Implementation

### Daemon and protocol
1. **New optional fields** on `ClaudeSession` (`packages/protocol/src/status.ts`):

   | Field | Meaning |
   |---|---|
   | `title` | The session's name, up to 120 characters |
   | `startedAt` | When the daemon first heard of the session; gives the order |
   | `since` | When the present state began; gives the time on the row |

   `at` stays "last event" and is now also set by events that don't change the state. `sessions` stays newest first, so the present Claude tile keeps working; the list sorts for itself.
2. **Title,** from the first of these that exists:
   1. `session_title` in the hook event (a name set with `/rename`; documented).
   2. The last `ai-title` line in the session's transcript. That is the name VS Code shows, for example "Phone controller for computer". Its format is internal, so it is read only in `status/claudeTranscript.ts`.
   3. The project's name. Two such sessions in one project become "Controller" and "Controller 2".
   - Read the last 256 KiB of the transcript at `UserPromptSubmit` and `Stop`, never before the hook has been answered. On this PC the last title was 1–26 KB from the end. If none is found, keep the one we have.
   - Checks on the path: `openTranscript` from [01](01-session-details.md) step 8. Only the title is kept from the file.
3. **Subagents don't change the state.** An event with an `agent_id` belongs to a subagent. Already built, as step 3 of [01](01-session-details.md); nothing to do here.
4. **Sessions that ended without saying so** (VS Code closed or crashed): after 30 minutes without an event, "Working" is shown as "No news", greyed, because a long command also looks like this. "Done" and "Stopped" are removed after 8 hours, "Needs input" and "No news" after 24. This is checked every minute, not only when another event comes.
5. **More than 8 sessions:** drop the oldest "Done" or "Stopped" first, and one that needs input last.

### Deck
6. **New add-on tile** `claude-sessions` (`tiles/claude-sessions/`), "Claude sessions", 4×3 by default, at least 2×1, on by default.
   - A row has a state dot, the title, the state in words, and the time in that state. The project's name is added when it differs from the title and there is room.
   - **Order:** sessions that need input first, the longest waiting on top. The others by `startedAt`, so rows don't jump.
   - The header shows the number of sessions. Rows that don't fit become "+2 more", with "1 needs input" if that is among them.
   - At 2×1: only counts, for example "1 waiting · 2 working".
   - No session: "No Claude session". No connection: "—", like the other status tiles.
   - Times count on the phone, corrected with the PC's clock, once a minute (once a second in the first minute), and only while visible.
7. **Tap on a row:** opens the popup for that session. While it needs input: the question or permission, as today. Otherwise: title, project, state and time. [03](03-tiles-and-sheet.md) later replaces this with the detail sheet. "+2 more" opens the full list. In edit mode a tap selects the tile.
   - `ClaudePopup` can already show any session by id; only `askingSession` looks at the newest alone.
   - Rows are at least 44 px high.
8. **Alerts for every session: built with [04](04-alerts.md) instead,** following these rules. `useClaudeAlerts` moves from the tile into the app and compares each session with its own previous state. This is step 4 of [04](04-alerts.md): with two Claude tiles on a page the phone vibrates twice today, and a third tile would make it worse.
   - A session seen for the first time after a connection is only remembered. One that appears later in "Needs input" does alert.
   - Several within 1 s: one vibration and one sound, "needs input" wins over "done". The voice says them one after the other, waiting ones first, at most two, then "and 2 more".
   - If a session's state changed before its sentence is spoken, the sentence is dropped.
9. **What is said:** "Claude is done: Fix login bug." and "Claude has a question: Phone controller." With one session only, the project's name as today. Titles are written by Claude from the conversation, so others in the room may hear what it is about: **Settings → Voice** gets "Say session titles", on by default. Off means the project's name.

## Scope Limits
- Read-only: no answering, starting or stopping, and no switching to the session's window on the PC.
- Only sessions that sent an event since the daemon started. After a daemon restart a session appears with its next event.
- Only this PC and this user. No cloud sessions, no history.
- The present Claude tile stays as it is and shows the newest session.

## Dependencies
- 05/03 and [01](01-session-details.md) (the subagent rule and the transcript reader). Not 02.
- No new hooks besides those of 01. The daemon has to be restarted.
- An older deck refuses the new fields. Update it over the cable first.

## Check When Done
- [ ] Tests: A needs input, B starts working → A stays on top and stays "Needs input".
- [x] Tests: a subagent's tool events don't change its session's state. (Done in 01.)
- [ ] Tests: rows keep their order while three sessions send events in turn.
- [ ] Tests: titles from the hook, from the transcript and from neither; a half line at the end; a path outside Claude's folder is refused.
- [ ] Tests: 9 sessions, with the oldest needing input: it stays.
- [ ] Alerts: two sessions done together give one vibration; three Claude tiles on the page give one; a page without a Claude tile still gives one; a reconnect gives none.
- [ ] 1, 3 and 8 sessions at 2×1, 2×2 and 4×3, portrait and landscape: no row is cut in half.
- [ ] Long and Hebrew titles look right.
- [ ] A screen reader reads a row as "Phone controller, needs input, 2 minutes".
- [ ] No prompt or answer text in the daemon's log or in messages to the phone, apart from the title and what 05/03 already sends.
- [ ] On the phone, with two real sessions in VS Code in the same project: both appear with the names VS Code shows, both alert, and a tap opens the right one.
- [ ] Close VS Code while a session works: it leaves the list, or shows "No news" after 30 minutes.
