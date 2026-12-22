# 05 – Keys, typing and trackpad

## Goal
Key combinations, typing, the trackpad and the scroll slider work on Windows and feel the same as on Linux.

## Implementation
1. **Keys:** `SendInput` with scan codes, so a combination means the same physical keys in every keyboard language. Friendly names map to scan codes, with the extended flag for arrows, Home, End, Delete and the right-hand keys. `Super` is the Windows key.
   - One combination is sent as one batch: down in order, up in reverse.
   - Keys the user is holding on the real keyboard can mix in. Check for held Ctrl, Alt, Shift and Windows keys first and wait up to 300 ms for them.
2. **Typing:** `KEYEVENTF_UNICODE`, which doesn't depend on the keyboard language. Hebrew and emoji work, which is better than ydotool on Linux. Enter and Tab are sent as real keys. Same limit of 2,000 characters, sent in pieces so slow apps keep up.
3. **Pointer:** relative moves. Windows applies its own acceleration on top of ours, so tune the speed on the real PC, and keep it a constant of the platform.
   - Buttons and wheel map directly; the wheel supports fine steps, so scrolling can be smoother.
   - Keep the rate limit and the merging of moves in `InputService`.
4. **Held buttons:** drag lock releases on disconnect, when the helper ends, and when the PC is locked.
5. **Administrator apps:** `SendInput` gives no error when Windows blocks it. Before keys and typing, compare the level of the window in front with ours. If it is higher, answer "This app runs as administrator". For the trackpad, show it once in the tile.
6. **Combinations Windows keeps for itself:** Ctrl+Alt+Delete can't be sent; the builder refuses it with a reason. Windows+L may not work through `SendInput`; the Lock action exists for that.

## Scope Limits
- No keyboard driver, and no way around the administrator limit.
- No absolute pointer position and no touch or pen input.
- Games that read the keyboard directly, or block synthetic input, are not a goal.

## Dependencies
- [03](03-helper.md).

## Check When Done
- [ ] Tests for the key table: every name in the builder has a code. A combination is always released, also after an error halfway.
- [ ] Alt+Left, Ctrl+Shift+T, Alt+Tab, Windows+D and the media keys work, with an English and with a Hebrew keyboard active.
- [ ] Typing "Hello, שלום 👋" and two lines arrives exactly, in Notepad, a browser and Windows Terminal.
- [ ] The trackpad follows without visible lag, also on a scaled screen and across two monitors.
- [ ] Task Manager in front (runs as administrator): the phone says so.
- [ ] Pulling the cable during a drag releases the button.
- [ ] Logs contain only the length of typed text.
