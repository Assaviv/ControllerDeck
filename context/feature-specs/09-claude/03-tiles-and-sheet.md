# 03 – Tiles and detail sheet

## Goal
The user puts small Claude tiles on the deck, one fact each, and picks which. Tapping one shows everything about the session.

```
+---------+ +---------+ +---------+ +----------+ +---------+
| Context | |  Week   | | Agents  | | Activity | | Tokens  |
|   62%   | |   74%   | | 2 busy  | | Editing  | |  1.2M   |
| #####   | | ######  | | 1 done  | | Grid.tsx | | ~$4.10  |
+---------+ +---------+ +---------+ +----------+ +---------+
                tap -> the detail sheet
```

A large overview tile was planned here and dropped on 2026-12-22: the list of all sessions ([06](06-session-list.md)) is already the large Claude tile, and its rows open the same sheet.

## Implementation
1. **New sources for the Status tile** (`tiles/status/`, `STATUS_SOURCES` in `packages/protocol/src/status.ts`), next to the present "Claude Code":

   | Source | Text | Number / bar |
   |---|---|---|
   | Claude context | "62% · 124k of 200k" | 62%, bar |
   | Claude usage | "Week 74% · resets Fri 15:00" | 74%, bar |
   | Claude agents | "2 working, 1 done" | 2 |
   | Claude activity | "Editing Grid.tsx · 3 min" | – |
   | Claude tokens | "1.2M tokens · about $4.10" | 1.2M |

   - Usage has a setting: 5 hours, week, or "the tightest" (the row the report marks as active).
   - Usage also shows the states of [02](02-plan-usage.md) step 4: an old value with its time, "Not signed in", "No plan limits", "Not available", "Needs the Claude Code command line".
   - Context without a known window size shows the tokens alone, never a guessed percentage. While Claude compacts: "Compacting…".
   - Colours: normal, amber from 80%, red from 95%. Colour is never the only sign; the number is always there.
2. **Which session?** Setting "Session": *Newest* (as today) or a project by name, chosen from the running ones. If that project has no session: "No session". Of two sessions in one project, the newest. Usage is for the whole account, so it doesn't have this setting.
3. **Detail sheet:** `ui/ClaudePopup.tsx` grows from "what Claude is asking" to the whole session.
   - Order: the open question or permission first, then state and activity, context, plan usage, subagents (type, description, running time), background tasks, tokens and cost. Model, effort and mode are in one line under the title.
   - A part without data is left out, with its heading.
   - Several sessions: tabs with the project's name. A dot marks one that needs input.
   - It no longer closes by itself when a question is answered, unless it was opened for that question. If the session ends while it is open, it says so.
   - Cost is labelled "Estimated, not your bill".
   - It asks for `claude.usage` only while it is open, so the PC doesn't call `claude` for nothing.
   - It can be opened for any session by id, which [06](06-session-list.md) needs.
4. **Taps:** today a tap runs the tile's action, and also opens the popup while Claude needs input. New Claude tiles open the sheet when they have no action of their own. Tiles already on the deck keep doing what they do.
5. **Times** count on the phone from the start time, once a second and only while visible. The PC's clock may differ, so use its time from the message as the base.
6. **Editor:** previews use sample values and never real ones.

## Scope Limits
- Nothing here can change what Claude does.
- No large overview tile and no charts.
- Alerts stay as they are; they are [04](04-alerts.md) and [06](06-session-list.md). A new tile must not add a second vibration or sound.

## Dependencies
- [01](01-session-details.md), [02](02-plan-usage.md).
- The daemon has to be restarted, because it checks the settings of the new tiles.

## Check When Done
- [ ] Every source in every format at 1×1, 2×1 and 2×2, portrait and landscape: nothing is cut off in the middle of a number.
- [ ] A field that is missing leaves no gap, no "undefined" and no "0%".
- [ ] The sheet with 1, 3 and 8 sessions, and with 16 subagents.
- [ ] Long names and Hebrew project names look right.
- [ ] The Claude tile the user has now looks and works as before.
- [ ] With the sheet closed and no usage tile on the page, the PC doesn't ask for the usage.
- [ ] A screen reader reads a bar as "Context, 62 percent".
- [ ] On the phone, with this project: start two subagents and follow them until they are done.
