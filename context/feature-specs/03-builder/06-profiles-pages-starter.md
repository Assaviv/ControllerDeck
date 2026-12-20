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
- The page shown is remembered per device and per profile (localStorage); the active profile is `activeProfileId` in the config, so switching it syncs to every device.
- `flow.page` is refused inside a sequence. Its pickers (`page-picker`, `profile-picker` widgets) are filled on the deck from its own copy of the config.
- The starter's folders fall back to `~` when `~/Repositories` does not exist (folder fields must exist).
- Duplicating a profile gives every page and tile a new id and points its "Go to page" buttons at the copies. Deleting a page drops its context rules.
