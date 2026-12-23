# 02 – Switcher and tiles that follow

## Goal
A tile shows the open projects and switches between them. Git and Claude tiles show the current project, and news from the other projects still reaches the user.

## Implementation
1. **Current project** (`state/project.ts`), decided on each phone:
   1. The pinned project, while it is open.
   2. The focused one from the PC.
   3. The last one shown, else the first in the list.
   - The pin is kept over a reload. If the project closes, the pin ends and the deck follows focus again.
2. **Projects tile** (`tiles/projects/`), 4×1 by default, on by default as an add-on.
   - One tab per project, at least 44 px high, with its name. The current one is filled; a pinned one has a pin.
   - A mark per tab: needs input (amber), working (moving dot), done and not looked at yet (green). The mark is also a word for a screen reader. "Done" is cleared when the project is shown.
   - **Tap another tab:** pins it and brings its window to the front.
   - **Tap the pinned tab:** unpins, back to following focus. **Tap the current tab when it isn't pinned:** brings its window to the front and pins it.
   - Too many for the width: "+2" opens a sheet with all of them. A waiting project is never hidden behind "+2" without a mark on it.
   - **At 1×1 or without room for two tabs:** one button with the current name and "next". It goes to the next project; one that needs input comes first.
   - One project: its name. None: "No project open".
3. **Bringing the window to the front:** `project.focus { id }`, with the window code of `dev.open-in-vscode`. The deck switches at once and doesn't wait for the PC. If the window can't be raised, the deck stays switched and says so for a moment. A project without a window only switches the deck.
4. **Tiles that follow.** Git and Claude tiles about one session (`claude`, context, agents, activity, tokens) get **Project** in the inspector: "Current project", "Newest session" (Claude only) or a fixed one, as today.
   - New tiles start with "Current project". Saved tiles don't change by themselves; the inspector offers "Use current project on all tiles of this page".
   - A tile that follows shows the project's name when no Projects tile is on the page.
   - Several sessions in one project: one that needs input first, else the newest.
   - Plan usage belongs to the account and doesn't follow.
   - While the new value is on its way, the tile shows "—", never the other project's value.
5. **The Claude sheet** opens for the session of the tile that was tapped. A tap in its list of sessions doesn't change the current project.
6. **Alerts cover every project** (09/04, 09/06), also when the deck is pinned.
   - With two or more projects open the voice always names the project: "Claude is done in assayag.dev: Fix login bug."
   - The deck doesn't switch by itself, and no popup opens.
7. **Context rules** work as before: they choose the page, not the project. A rule for VS Code that shows the "Code" page gives that page with the focused project.

## Scope Limits
- No order of tabs by hand and no hiding of a project.
- No swipe on the tile to change the project: a swipe turns the page.

## Dependencies
- [01](01-open-projects.md), 09/03, 09/04, 09/06.
- A new tile type and new tile settings: update the PC first, then reload the phone, then add the tile.

## Check When Done
- [ ] Tests: follow, pin, unpin, the pinned project closes, a reload, no connection, two phones with different pins.
- [ ] Tests: after a switch no tile shows a value of the other project, also when answers arrive late.
- [ ] Tests: an old layout looks and works as before.
- [ ] Tests: the pinned project works while the other needs input: mark, vibration and voice with its name, no switch.
- [ ] 1, 2, 3 and 8 projects at 1×1, 2×1 and 4×1, portrait and landscape; long and Hebrew names.
- [ ] A swipe or long press that starts on a tab doesn't switch.
- [ ] On the phone, with two real VS Code windows: Git and Claude always show the same project, and a tap raises the right window.
- [ ] A screen reader reads a tab as "assayag.dev, needs input".
