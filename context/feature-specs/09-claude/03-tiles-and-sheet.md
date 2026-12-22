# 03 – Tiles, overview and detail sheet

## Goal
The user puts small Claude tiles, or one large overview, on the deck. Tapping any of them shows everything about the session.

## Implementation
1. **New sources for the Status tile** (`tiles/status/`), next to the present "Claude Code":

   | Source | Text | Number / bar |
   |---|---|---|
   | Claude context | "62% · 124k of 200k" | 62%, bar |
   | Claude usage | "Week 74% · resets Fri 15:00" | 74%, bar |
   | Claude agents | "2 working, 1 done" | 2 |
   | Claude activity | "Editing Grid.tsx · 3 min" | – |
   | Claude tokens | "1.2M tokens · about $4.10" | 1.2M |

   - Usage has a setting: 5 hours, week, or "the tightest" (the row the report marks as active).
   - Colours: normal, amber from 80%, red from 95%. Colour is never the only sign; the number is always there.
2. **Which session?** Setting "Session": *Newest* (as today) or a project by name, chosen from the running ones. If that project has no session: "No session". Usage is for the whole account, so it doesn't have this setting.
3. **Overview tile**, a new add-on type `claude-overview`, at least 2×2, on by default.
   - Project and state, then rows: activity, context, 5 hours, week, agents. The model and mode go in the corner.
   - Rows that don't fit are left out from the bottom. State and context stay longest.
   - With several sessions: a dot per session, and a tap on a dot changes it. Swiping stays reserved for pages.
4. **Detail sheet:** `ui/ClaudePopup.tsx` grows from "what Claude is asking" to the whole session.
   - Order: the open question or permission first, then activity, context, plan usage, subagents (type, description, running time), background tasks, tokens and cost.
   - Several sessions: tabs with the project's name.
   - It no longer closes by itself when a question is answered, unless it was opened for that question.
   - Cost is labelled "Estimated, not your bill".
5. **Taps:** today a tap runs the tile's action, and also opens the popup while Claude needs input. New Claude tiles open the sheet when they have no action of their own. Tiles already on the deck keep doing what they do.
6. **Times** count on the phone from the start time, once a second and only while visible. The PC's clock may differ, so use its time from the message as the base.
7. **Editor:** previews use sample values and never real ones.

## Scope Limits
- Nothing here can change what Claude does.
- No charts.

## Dependencies
- [01](01-session-details.md), [02](02-plan-usage.md). The rows of [06](06-session-list.md) open this sheet too.

## Check When Done
- [ ] Every source in every format at 1×1, 2×1 and 2×2, portrait and landscape: nothing is cut off in the middle of a number.
- [ ] A field that is missing leaves no gap, no "undefined" and no "0%".
- [ ] The overview with 1, 3 and 8 sessions, and with 16 subagents.
- [ ] Long names and Hebrew project names look right.
- [ ] The Claude tile the user has now looks and works as before.
- [ ] A screen reader reads a bar as "Context, 62 percent".
- [ ] On the phone, with this project: start two subagents and follow them until they are done.
