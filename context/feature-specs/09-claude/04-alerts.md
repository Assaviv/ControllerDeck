# 04 – Alerts

## Goal
The phone tells the user when a plan limit gets close, a subagent finishes, or Claude stops on an error, in addition to "done" and "needs input".

## Implementation

| Event | Vibration | Sound | Voice |
|---|---|---|---|
| Plan limit reaches 80% | `[80, 60, 80]` | Soft warning | "Weekly limit at 80 percent." |
| Plan limit reaches 95% | `[200, 80, 200]` | Warning | "Weekly limit at 95 percent." |
| A full limit has reset | `[60]` | Soft tick | "The 5 hour limit has reset." |
| Subagent finished | `[30]` | Soft tick | – |
| Claude stopped on an error | `[80, 80, 200]` | Error tone | "Claude stopped with an error in Controller." For a limit: "Claude stopped. The plan limit is reached." |

1. **Once each.** A limit alert fires once per threshold and window, identified by kind and reset time. The last alerts are kept on the phone, so a reload doesn't repeat them. If the first value seen is already above 95%, only that alert comes.
2. **Not after connecting:** the first value after opening the app or reconnecting is only remembered, as today. Exception: a limit that is over a threshold and hasn't been reported yet.
3. **Subagents:** several that finish within 2 s give one tick. None if the whole turn ends at the same moment; "done" is enough.
4. **On every page and for every session.** `useClaudeAlerts` moves out of the tile into the app, which subscribes to `claude` by itself, and to `claude.usage` when limit alerts are on. This was step 8 of [06](06-session-list.md) and is built here, with all its rules:
   - Each session is compared with its own previous state. One seen for the first time after a connection is only remembered. One that appears later in "Needs input" does alert.
   - Several within 1 s: one vibration and one sound, "needs input" wins over "done". The voice says them one after the other, waiting ones first, at most two, then "and 2 more".
   - If a session's state changed before its sentence is spoken, the sentence is dropped.
5. **"Done" with work in the background** no longer alerts. It comes when the session is really done ([01](01-session-details.md) step 4).
6. **Settings → Claude alerts,** per phone: one switch each for done, needs input, plan limit, subagent finished, error. All on by default; "subagent finished" can be frequent, so it is the softest one. Sound and voice volume apply as they do now.
7. **Context almost full** was offered and not chosen. The tile's colour shows it.
8. **What is spoken:** the event and the session's project (its title once [06](06-session-list.md) step 9 is built), never a description, command or error text.

## Scope Limits
- Only while the app is open and in front. No push notifications.
- Fixed thresholds.

## Dependencies
- [01](01-session-details.md), [02](02-plan-usage.md), and sounds and voice from 05/07 and 05/08.

## Check When Done
- [ ] Tests: 79 → 81 → 85 → 96% gives two alerts; a reload gives none; a new window starts again.
- [ ] Five subagents finishing together give one tick.
- [ ] Alerts come on a page without a Claude tile, and only once on a page with three.
- [ ] Session A needs input while B is newer: it still alerts. Two sessions done together give one vibration. A reconnect gives none.
- [ ] Each switch turns off exactly its own alert.
- [ ] Done and needs input sound as before.
- [ ] On the phone: every alert once, with test values sent through the hook route.
