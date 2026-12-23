# 03 – Buttons for the current project

## Goal
One button does its job in the project that the deck shows: a terminal there, Claude there, its folder, its window. Two projects no longer need two sets of buttons.

## Implementation
1. **Folder fields can be "Current project".** It is a fixed choice in the folder picker, for `terminal.new`, `claude.open`, `dev.open-in-vscode` and `files.open-folder`. In the layout it is saved as a marker that can't be mistaken for a path.
2. **The phone says which project:** `invoke` gets an optional `projectId`. The daemon looks it up in its own list of open projects and uses the folder from there.
   - The phone never sends a path. An unknown or closed id is refused with "This project is closed".
   - Without an id (an action started another way) the focused project is used.
   - A sequence uses the project from its start for all steps, also if the deck switches meanwhile.
3. **Which folder:** the project's repository if it has one, else its folder. For `dev.open-in-vscode` always the folder that the window has.
4. **Claude for the project:** `claude.open` starts a new session in a terminal, as today. If the project already has a VS Code window, that is a second session next to the one in VS Code; the picker says so.
5. **Shortcuts for the project's window:** `keys.combo` gets the option "In the project's window". The window is brought to the front first, and the keys are pressed only after the desktop confirms that it has focus. If that takes more than a second, nothing is pressed and the phone says so. Without the option, keys go to the focused window as today.
6. **Labels:** a button that follows shows the project's name in small letters when no Projects tile is on the page.

## Scope Limits
- No typing of text into the other project's window: the option is for key combinations only.
- No commands to VS Code other than keys and opening a folder.

## Risks
- **Keys in the wrong window.** Focus can change between the check and the press. The check comes right before the press; the time between them stays a few milliseconds, but not zero.
- **An older deck refuses the new marker.** Update as in [02](02-switcher-and-tiles.md).

## Dependencies
- [01](01-open-projects.md), [02](02-switcher-and-tiles.md).

## Check When Done
- [ ] Tests: each of the four actions with an id, without one, and with an unknown or closed one.
- [ ] Tests: the phone can't make the daemon use a folder that isn't in the list.
- [ ] Tests: a sequence keeps its project while the deck switches.
- [ ] Tests: the window never gets focus → no key is pressed.
- [ ] On the PC, with two windows: "Terminal here" opens in the right repository for both, 10 out of 10 times while switching.
