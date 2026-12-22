# 05 – Add-ons (tile types) — status

Every tile type is an add-on: the user enables it and places it on the grid at any size. This feature adds the registry and the non-button tiles: live status, Claude Code status, sliders, trackpad, keyboard and folders.

| # | Sub-feature | Layer | Depends on | Status | PR |
|---|---|---|---|---|---|
| 01 | [Tile add-on registry](01-tile-addon-registry.md) | Deck + Protocol | 03-builder/04 | 🟨 Built (tests green, phone check pending) | [#1](https://github.com/Assaviv/ControllerDeck/pull/1) |
| 02 | [Status tiles + providers](02-status-tiles.md) | Protocol + Daemon + Deck | 01 | 🟨 Built on `feat/status-tiles` (tests green, phone check pending) | |
| 03 | [Claude Code hooks](03-claude-code-hooks.md) | Daemon + install | 02 | 🟨 Implemented, tests green; phone check pending | `feat/claude-hooks` |
| 04 | [Sliders / dials](04-sliders-dials.md) | Protocol + Daemon + Deck | 01 | ⬜ Not started | |
| 05 | [Trackpad + keyboard](05-trackpad-keyboard.md) | Protocol + Daemon + Deck | 01, 02-core-connectors/02 | 🟨 Implemented, tests green; phone check pending | `feat/trackpad-keyboard` |
| 06 | [Folders + page-switch tiles](06-folders-pages.md) | Deck | 01 | ⬜ Not started | |
| 07 | [Sound effects](07-sound-effects.md) | Deck | 03 (Claude sounds) | ⬜ Not started | |
| 08 | [Voice announcements](08-voice-announcements.md) | Deck | 07 | ⬜ Not started | |

02, 04, 05 and 06 can run in parallel after 01. 03 needs 02. 07 can start any time; 08 builds on 07's settings and timing.

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## Key decisions
- **Add-on = `{type, title, icon, defaultSize, minSize, propsSchema (zod), Render, Editor?, hasAction}`**, registered in `apps/deck/src/tiles/`. The built-in Button tile is migrated to this shape too.
- The daemon knows the add-on **props schemas** (they live in the shared protocol package), so a config `put` validates the tile props as well.
- **Enabled add-ons** are listed in the synced config's `settings.enabledAddons` (config-wide, not per phone: which tile types exist is a property of the layout every phone shows). Absent = each type's `defaultEnabled` (Button on). Disabling one hides it from the add-tile sheet; existing tiles render as "Add-on off".
- **High-rate input** (trackpad, sliders) is sent at most once per animation frame, and the daemon applies only the latest value (no queue).
- **Sound and voice are per-device settings**, each a 0–100 volume slider (0 = off, no separate switch): **Sound effects** (synthesised Web Audio, no files) and **Voice** (the phone's own TTS via the Web Speech API). Spoken text never includes commands, paths or Claude's message, only the event and the project name.
- Status data is **pull-subscribed**: tiles subscribe by key, and providers poll or listen only while someone is subscribed.

## Out of scope, planned for
- Third-party add-ons loaded at runtime. For now, all add-ons are in-repo modules.
- Charts or history in status tiles (a CPU sparkline could come later).

## Branches
- From 05/01 on, work goes through PRs into `main`: 05/01 + the swipe fix in PR #1 (`feat/addon-registry`), 05/02 on `feat/status-tiles` (branched from it), 05/03 on `feat/claude-hooks`.
- 05/03 follow-up: the needs-input popup (what Claude is asking) on `feat/claude-input-popup`.
- 05/05 on `feat/trackpad-keyboard`.
