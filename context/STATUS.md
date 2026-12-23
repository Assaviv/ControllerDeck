# ControllerDeck — status

High-level plan: [PLAN.md](PLAN.md). Each feature has its own folder under [feature-specs/](feature-specs/). The folder holds a `STATUS.md` with one row per sub-feature, plus one spec file per sub-feature.

| # | Feature | Milestone goal | Depends on | Status |
|---|---|---|---|---|
| 01 | [Skeleton](feature-specs/01-skeleton/STATUS.md) | Phone over USB → paired → one tile opens a URL on the PC | – | ✅ Done (USB, pairing, full-screen, vibration, keep-awake confirmed on the phone) |
| 02 | [Core connectors](feature-specs/02-core-connectors/STATUS.md) | Keys, apps, terminal, Claude Code, search, media, sequence | 01 | ✅ Done (all 7 confirmed on the PC and phone) |
| 03 | [Builder](feature-specs/03-builder/STATUS.md) | Build and edit tiles on the phone or PC from the catalog | 01, 02/01 | ✅ Done (all 7 confirmed on the PC and phone) |
| 04 | [GNOME extension](feature-specs/04-gnome-extension/STATUS.md) | Window control and switching pages by the active app | 02/01, 03/01 | 🟨 01–03 merged (extension, D-Bus client + context, window connectors; window tracking confirmed on the phone); 04 context rules built on `main` (tests green, phone check pending) |
| 05 | [Add-ons](feature-specs/05-addons/STATUS.md) | Status tiles, Claude Code hooks, sliders, trackpad, keyboard, folders, sound, voice | 03 | 🟨 01 add-on registry (#1), 02 status tiles (#3) and 04 sliders (#9) built, phone check pending; 03 Claude Code hooks done and confirmed on the phone (#5–#7); 05 trackpad + keyboard (#11, voice typing in #12) built, trackpad and voice typing confirmed on the phone, other checks pending; 07 sound effects (#13) built, phone check pending; 08 voice announcements (#14) built, Claude question announcement confirmed on the phone, other checks pending; 06 folders + page links (#20) built, phone check pending |
| 06 | [Bluetooth connection](feature-specs/06-bluetooth/STATUS.md) | Connect by Bluetooth as well as by cable | 01 | 🟨 01 feasibility check done on the phone: it works; 02 PC link and 03 phone transport built (#17), working on the phone, other checks pending; 04 settings and setup guide built (#19), phone check pending |
| 07 | [Other Linux distributions and desktops](feature-specs/07-linux/STATUS.md) | Ubuntu, Debian and Arch, KDE Plasma, Sway and Hyprland | 01–06 tested | 🟨 All four built: 01 platform layer, 02 installer and other GNOME distributions, 03 KDE Plasma, 04 Sway and Hyprland (02, 03 and Sway tested in containers only, Hyprland only with fakes); check on the PC and phone pending |
| 08 | [Windows](feature-specs/08-windows/STATUS.md) | The same deck for a Windows 11 PC | 07/01 | ⬜ Specs written, not started |
| 09 | [More about Claude Code](feature-specs/09-claude/STATUS.md) | All sessions in one list, subagents, context, plan usage, activity, alerts, answering from the phone | 05/03 | 🟨 01 session details built on `feat/claude-session-details` (tests green, PC/phone check pending); 02 plan usage built on `feat/claude-plan-usage` (tests green, checks by hand pending); 03 tiles and detail sheet built on `feat/claude-tiles` (tests green, phone check pending); 04 alerts built on `feat/claude-alerts` (tests green, phone check pending); 05 answering from the phone built on `feat/claude-answers` (tests green, VS Code and phone check pending); 06 all sessions in one list built on `feat/claude-sessions` (tests green, phone check pending) |
| 10 | [Several projects at once](feature-specs/10-projects/STATUS.md) | One current project for all tiles, a switcher, news from every project | 04, 09/06 | ⬜ Specs written, not started |

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## Integration
All work is on **`main`** (local, not pushed); the feature worktrees are gone. Manual test guide: [TESTING.md](TESTING.md).

Recent additions on `main`, not yet confirmed on the phone:
- One built-in 2×1 status cell (connection, focused app, settings) instead of a header; a 1 s popup when PC focus changes.
- Landscape edit mode (rail, side panel, scrolling grid) and home-screen style drag-to-reorder, in edit mode and on the deck.
- 03/06: swipe between pages with dots, profile switcher in Settings, a "Pages and profiles" sheet in edit mode, `flow.page` ("Go to page") buttons, and the "Dev" starter profile on first run.
- 04/04: context rules — the deck shows a page when the PC focuses a matching app (Pages → Rules in edit mode; per-device "Auto-switch pages" toggle in Settings).
- Profile per phone: each device keeps its own profile (and page); switching no longer writes the config. `activeProfileId` is just the default for new phones (★, "Make … the default" in the Pages sheet).
- Review fixes: slow title patterns refused (`(a+)+`, back-references) and titles matched on 256 chars; no auto-switch while touching the deck; swipe uses the page at pointerdown and pointer capture; "Go to page" buttons to a deleted page/profile block Save; Discard restores the page shown before editing; landscape edit rail shows the page name on its own line.
- Sheets (Rules, Pages and profiles, Page settings, Add tile) have a pinned title bar with ✕; Rules and Pages also a pinned footer with **Done** and where to Save.
- Context rules follow-up: "When no rule matches" (Go back — default, Go to page, Stay; synced in the config as `contextFallback`), a 300 ms settle delay (Alt+Tab doesn't flash pages), overview/desktop and same-app dialogs ignored, manual pause 2 s, a faint "auto" mark by the page dots, and Settings → **Add rule for this window**.
- 05/01: tile add-on registry — every tile type is a module under `apps/deck/src/tiles/` (Button migrated, looks and works as before); tile `props` are validated per type on save; Settings → **Add-ons** switches types on/off for the whole config (`settings.enabledAddons`); tiles of a switched-off type show "Add-on off" and do nothing.
- 05/03 (`feat/claude-hooks`): Claude Code hooks — a Status tile source **Claude Code** shows the newest session's state (working / needs input / done), project and message, and vibrates on needs-input and done. `install.sh` adds the hook to `~/.claude/settings.json`.
- 05/04 (`feat/sliders`): sliders and dials — a **Slider** tile type (bar or dial, vertical or horizontal) for the PC volume, screen brightness, media position or scrolling (spring-back). Drags send at most one value per frame; the PC applies only the latest, so a fast drag leaves no backlog. The thumb follows changes made on the PC.
- 05/02: status tiles — a **Status** tile type showing CPU, memory, now playing, volume, a git repo (branch, changes, ahead/behind), the clock or the focused app, as text, a big number or a bar, with an optional tap action. Only tiles on the page shown subscribe; the PC runs each data source only while subscribed.
- 05/05 (#11, #12): **Trackpad** tile (drag = move, tap = click, two fingers = right-click / scroll, long-press = drag lock) and **Keyboard** tile (type or dictate text, send with Enter or the Send button, quick keys). Both are add-ons that start switched off (Settings → Add-ons).
- 05/06 (#20): **Folder** tile (opens a grid of its own, up to 3 deep; Android's Back closes it; tap it in edit mode to edit its contents) and **Page link** tile (jumps to a page or profile). Update the PC first, then reload the phone, then add one.
- 05/07 (#13): sound effects — a click on every press, a shutter for screenshots, an error tone, Claude done / needs-input sounds and a soft tick on a page change, all synthesised on the phone. Settings → **Sound effects** sets the volume per phone (0 = off).
- 05/08 (#14): voice announcements — the phone says when Claude is done or needs you (with the project name), when a screenshot is saved and which button failed; never commands, paths or messages. Settings → **Voice** sets the volume per phone (0 = off) and the English voice.

- The play deck shows each page exactly as laid out in the editor (its cols×rows and tile positions), in both portrait and landscape; the settings cell takes the first free spot, or a strip below a full grid.

## Confirmed on the real phone (by the user)
- USB connection over `adb reverse` and pairing.
- Phone app: full-screen, vibration, screen stays awake.
- Config live sync between the PC and the phone.
- The grid editor (03/03).
- Window tracking: the focused-app line, fed by the GNOME extension (04/01–02).

Not yet confirmed: the tile inspector and action picker (03/04–05) and the colourful deck — see [TESTING.md](TESTING.md) "Colourful deck" and "03/04–05 Build a tile in the UI".

## Fixed decisions
- **Android only.** The phone connects over a USB cable through `adb reverse`, and the daemon binds to `127.0.0.1:7420` only. Bluetooth is a second, optional connection, off by default ([06](feature-specs/06-bluetooth/STATUS.md)).
- **PWA**, opened at `http://localhost:7420`, which Chrome treats as a secure page. It uses Wake Lock, `navigator.vibrate` and full-screen display.
- **TypeScript everywhere.** The daemon is Node 22 + Fastify. The deck is React + Vite. Shared zod schemas live in `packages/protocol`.
- **One machine:** Fedora, GNOME, Wayland. A GNOME Shell extension is part of v1. Other systems are planned in [07](feature-specs/07-linux/STATUS.md) and [08](feature-specs/08-windows/STATUS.md).
- **Catalog-only execution.** The phone sends `{connector, params}`, the daemon validates them with zod, and processes are spawned from argv with `shell: false`. Nothing runs from free-hand shell text.
- **Every tile type is an add-on** placed on the grid by the user.
- The builder runs on both the phone and the PC browser. The config lives on the PC.
- Pre-production: no backward-compatibility code for config or protocol versions until v1 ships.
