# 10 – Several projects at once — status

With two VS Code windows open, the deck mixes them: the Git tile is fixed to one folder, while the Claude tile shows whichever session was active last. This feature gives the deck one **current project**. All project tiles and buttons follow it, and one tap switches the project on the phone and on the PC.

| # | Sub-feature | Layer | Depends on | Status | PR |
|---|---|---|---|---|---|
| 01 | [Open projects](01-open-projects.md) | Daemon + Protocol | 04, 09/06 | ⬜ Not started | |
| 02 | [Switcher and tiles that follow](02-switcher-and-tiles.md) | Deck + Protocol | 01 | ⬜ Not started | |
| 03 | [Buttons for the current project](03-buttons.md) | Daemon + Protocol + Deck | 01, 02 | ⬜ Not started | |

They are built in this order. After 02 the mix-up is gone; 03 adds the buttons.

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## How it looks
```
+---------------------------------------+
| [ Controller ]   [ assayag.dev   (!) ]|   Projects tile
+---------------------------------------+
+----------+ +----------+ +----------+
| Claude   | | Git      | | Terminal |      all of these belong to
| Working  | | main +3  | | here     |      the project that is marked
+----------+ +----------+ +----------+
```

## Key decisions
Chosen by the user on 2026-12-23:
- **The deck follows the focused VS Code window.** Tapping a tab pins the deck to that project until it is unpinned. In other apps the deck stays on the last project.
- **A tap also brings the project's window to the front,** so that shortcuts and typing go to the project the phone shows.
- **The switcher is a tile** that the user places, not a bar on every page.
- **Nothing is lost from the other project.** Vibration, sound and voice cover every project and name it. Its tab gets a mark when Claude needs input there. The deck never switches because of that.

Follow from these:
- **Focus belongs to the PC, the pin to the phone.** Two phones can show different projects.
- **A tile can still be fixed to one project.** Existing layouts stay as they are until a tile is set to "Current project".
- **A project is a folder that VS Code has open,** or the folder of a Claude session without such a window. Nothing has to be set up.

## Out of scope, planned for
- Another page or layout per project.
- Other editors (JetBrains, Zed). 01 keeps the source of the list in one module, so that they can be added.
- VS Code windows with a remote folder (SSH, container, WSL).
- Opening a project that is not open yet: the "Open in VS Code" button does that.
- Answering a request in the project that is not shown: tap its tab first, or use the list of all sessions.

## Branches
One branch and PR per sub-feature into `main`.
