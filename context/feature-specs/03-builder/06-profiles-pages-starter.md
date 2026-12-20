# 06 – Profiles, pages, starter profile

## Goal
Several pages per profile, several profiles, and a useful starter profile on first run.

## Implementation
1. Deck mode: swipe left/right between pages, with page dots at the bottom. A profile switcher sits in settings.
2. Edit mode:
   - Pages: add, rename, reorder, duplicate, delete.
   - Profiles: add, rename, duplicate, delete, set active.
3. The `flow.page` connector (`{pageId}` / `{profileId}`) is handled on the client. The daemon accepts it in the catalog, but the deck intercepts it and switches locally.
4. `apps/daemon/src/config/starter.ts` holds the starter profile "Dev":
   - Page 1:
     - Back (`Alt+Left`), Forward (`Alt+Right`)
     - New Terminal
     - Claude Code (`~/Repositories`, `--continue`)
     - Google Search (prompt)
     - VS Code
     - Play/Pause
     - Volume −/+ (until the slider add-on exists)
     - Lock
     - Screenshot
   - Page 2: GitHub search, Copy clipboard to phone, Paste snippet, Mute mic.

## Scope Limits
- Context-based switching is 04/04.

## Dependencies
- None.

## Check When Done
- [ ] First run (no config file) shows the starter profile, and every tile works.
- [ ] Swiping between pages is smooth on the phone. Profile switching persists after a reload.

## Notes (as built)
- **Profile and page are per phone** (`apps/deck/src/state/nav.ts`, localStorage `controllerdeck.profile` / `controllerdeck.pages`): each device shows its own profile and, per profile, its own page. Switching (Settings, a `flow.page` button, auto-switch, the profile chips in the Pages sheet) never writes the config, so it doesn't use the daemon's undo history and doesn't raise "changed elsewhere" on another phone's open edit. `config.activeProfileId` is only the **default** for a device that hasn't picked a profile (shown with a ★; "Make … the default for new phones" in the Pages sheet changes it in the draft). A stored profile that no longer exists falls back to the default, then to the first profile (`viewedProfile`). Edit mode edits the profile this phone shows. Discard (or Reload after "changed elsewhere") puts back the profile/page shown before editing (`followEditSessions`), so a page added and then discarded isn't left selected.
- Page swipes: the strip's transform is written to the DOM during the gesture (no re-render per pointer move); the target page is computed from the page shown at pointerdown; the deck captures the pointer once a swipe starts and snaps back if the capture is lost.
- `flow.page` is refused inside a sequence. Its pickers (`page-picker`, `profile-picker` widgets) are filled on the deck from its own copy of the config. With both set, the page wins (its profile is switched to as well); the form's hints say so. Profile only: shows the page this phone last had open in that profile.
- The starter's folders fall back to `~` when `~/Repositories` does not exist (folder fields must exist).
- Duplicating a profile gives every page and tile a new id and points its "Go to page" buttons at the copies (page links and links to the profile itself). Deleting a page drops its context rules. "Go to page" buttons whose page (or, without a page, profile) was deleted are flagged (`brokenPageLinks`, part of `invalidTiles`): the editor outlines them, the Pages sheet says how many after a delete, and Save waits until they point elsewhere.
