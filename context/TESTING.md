# ControllerDeck — manual test guide

One guide for everything that is built so far (features 01, 02, 03/01–07, 04/01–04, 05/01–05, 05/07–08, plus the colourful deck).
Automated tests already cover the logic with mocks (`corepack pnpm test`); this guide is for the checks that need the real phone, the real desktop and real tools.

Work in the main checkout: `cd ~/Repositories/Controller/ControllerDeck` (branch `main`).

---

## 1. Prerequisites (once)

```bash
# Build everything (Node 22 comes from mise; pnpm via corepack — don't install pnpm globally)
corepack pnpm install && corepack pnpm -r build

# Packages (it shows the list and asks once), a udev "uaccess" rule that lets only the user at
# the screen write /dev/uinput (no group membership), the ydotoold user unit, the Claude Code
# hooks and the GNOME extension. Safe to re-run.
scripts/install.sh
# → then check: systemctl --user status ydotoold   (should be active)

# → log out and back in (Wayland can't reload GNOME Shell), then switch on the extension
#   (window connectors + active-window context):
gnome-extensions enable controllerdeck@local
gnome-extensions info controllerdeck@local        # State: ACTIVE
```

Phone (Android):
1. Settings → About phone → tap **Build number** 7× → Developer options → enable **USB debugging**.
2. Plug in the cable. Accept **"Allow USB debugging?"** on the phone (tick "Always allow from this computer").
3. On the PC: `adb devices` lists the phone as `device` (not `unauthorized`).

Other tools the connectors use, already on Fedora Workstation: `gio`, `gtk-launch`, `ptyxis`, `wl-copy`/`wl-paste`, `wpctl`, `loginctl`, `notify-send`, `gdbus`, `systemd-run`. VS Code (`code`) and Claude Code (`claude`, in `~/.local/bin`) for their tiles.

## 2. Start the daemon

Foreground (easiest for testing — logs in the terminal):

```bash
cd apps/daemon && node dist/main.js
# or with debug logs:  LOG_LEVEL=debug node dist/main.js
```

It listens on `127.0.0.1:7420` only, watches adb and runs `adb reverse tcp:7420 tcp:7420` when the phone appears, and connects to the GNOME extension over D-Bus.

As a service instead (optional):

```bash
cp scripts/systemd/controllerdeck.service ~/.config/systemd/user/
# edit ExecStart if the repo isn't at ~/Repositories/Controller/ControllerDeck (the unit points at the main checkout)
systemctl --user daemon-reload && systemctl --user enable --now controllerdeck
journalctl --user -u controllerdeck -f
```

The unit is bound to `graphical-session.target`, so it starts with your GNOME login and gets `WAYLAND_DISPLAY` (needed by the clipboard tiles). GNOME already imports it into the user manager — check with `systemctl --user show-environment | grep WAYLAND_DISPLAY`. On another desktop, run `systemctl --user import-environment WAYLAND_DISPLAY DISPLAY` before starting the unit.

## 3. Pair the phone and install the PWA

1. With the daemon running and the phone plugged in: `adb reverse --list` shows `tcp:7420 tcp:7420` within ~2s.
2. On the phone, open Chrome at **`http://localhost:7420`**.
3. On the "Pair this phone" screen tap **Show code on PC**. A GNOME notification "ControllerDeck pairing" shows a 6-digit code. Type it on the phone.
4. Chrome menu → **Install app** (or "Add to Home screen"). Open it from the home screen: it runs full-screen.
5. In the app's settings (gear): turn on **Keep screen awake** and **Vibration**.

## 4. Load the example deck

Write a test script first (the Script tile runs it):

```bash
mkdir -p ~/.config/controllerdeck/scripts
printf '#!/bin/sh\necho "hello from $(hostname) at $(date +%%T)"\nuname -sr\n' > ~/.config/controllerdeck/scripts/hello.sh
chmod +x ~/.config/controllerdeck/scripts/hello.sh
```

Then paste this into `~/.config/controllerdeck/config.json` (back up yours first: `cp ~/.config/controllerdeck/config.json{,.bak}`). The daemon watches the file: a running phone updates within about a second. An invalid hand edit is ignored with a warning in the daemon log; an invalid file at startup is moved aside to `config.invalid-<time>.json` and the default config is used.

The folder fields (`~/Repositories/Controller/ControllerDeck`, `~/Repositories`) must exist under your home. "Focus Code" uses VS Code's desktop id `com.microsoft.VSCode.desktop`.
This exact JSON is checked by `apps/daemon/src/config/example-config.test.ts` against the real schema and connector registry (a copy is in `context/examples/config.json`).

<!-- example-config -->
```json
{
  "version": 1,
  "rev": 0,
  "activeProfileId": "test",
  "profiles": [
    {
      "id": "test",
      "name": "Test deck",
      "pages": [
        {
          "id": "main",
          "name": "Main",
          "grid": { "cols": 4, "rows": 6 },
          "tiles": [
            { "id": "back", "type": "button", "pos": { "x": 0, "y": 0, "w": 1, "h": 1 }, "label": "Back", "icon": "arrow-left",
              "props": {}, "action": { "connector": "keys.combo", "params": { "combo": "Alt+Left" } } },
            { "id": "forward", "type": "button", "pos": { "x": 1, "y": 0, "w": 1, "h": 1 }, "label": "Forward", "icon": "arrow-right",
              "props": {}, "action": { "connector": "keys.combo", "params": { "combo": "Alt+Right" } } },
            { "id": "terminal", "type": "button", "pos": { "x": 2, "y": 0, "w": 1, "h": 1 }, "label": "Terminal", "icon": "terminal",
              "props": {}, "action": { "connector": "terminal.new", "params": {} } },
            { "id": "claude", "type": "button", "pos": { "x": 3, "y": 0, "w": 1, "h": 1 }, "label": "Claude", "icon": "bot",
              "props": {}, "action": { "connector": "claude.open", "params": { "project": "~/Repositories/Controller/ControllerDeck" } } },

            { "id": "vscode", "type": "button", "pos": { "x": 0, "y": 1, "w": 1, "h": 1 }, "label": "VS Code", "icon": "code",
              "props": {}, "action": { "connector": "dev.open-in-vscode", "params": { "folder": "~/Repositories/Controller/ControllerDeck" } } },
            { "id": "search", "type": "button", "pos": { "x": 1, "y": 1, "w": 1, "h": 1 }, "label": "Search", "icon": "search",
              "props": {}, "action": { "connector": "web.search", "params": { "engine": "google" } } },
            { "id": "github", "type": "button", "pos": { "x": 2, "y": 1, "w": 1, "h": 1 }, "label": "GitHub", "icon": "globe",
              "props": {}, "action": { "connector": "web.search", "params": { "engine": "github" } } },
            { "id": "repos", "type": "button", "pos": { "x": 3, "y": 1, "w": 1, "h": 1 }, "label": "Repos", "icon": "folder",
              "props": {}, "action": { "connector": "files.open-folder", "params": { "path": "~/Repositories" } } },

            { "id": "prev", "type": "button", "pos": { "x": 0, "y": 2, "w": 1, "h": 1 }, "label": "Prev", "icon": "skip-back",
              "props": {}, "action": { "connector": "media.control", "params": { "action": "previous" } } },
            { "id": "playpause", "type": "button", "pos": { "x": 1, "y": 2, "w": 1, "h": 1 }, "label": "Play/Pause", "icon": "play",
              "props": {}, "action": { "connector": "media.control", "params": { "action": "play-pause" } } },
            { "id": "next", "type": "button", "pos": { "x": 2, "y": 2, "w": 1, "h": 1 }, "label": "Next", "icon": "skip-forward",
              "props": {}, "action": { "connector": "media.control", "params": { "action": "next" } } },
            { "id": "mute", "type": "button", "pos": { "x": 3, "y": 2, "w": 1, "h": 1 }, "label": "Mute", "icon": "volume-x",
              "props": {}, "action": { "connector": "audio.volume", "params": { "mode": "mute-toggle" } } },

            { "id": "voldown", "type": "button", "pos": { "x": 0, "y": 3, "w": 1, "h": 1 }, "label": "Vol −", "icon": "volume-down",
              "props": {}, "action": { "connector": "audio.volume", "params": { "mode": "down", "step": 5 } } },
            { "id": "volup", "type": "button", "pos": { "x": 1, "y": 3, "w": 1, "h": 1 }, "label": "Vol +", "icon": "volume",
              "props": {}, "action": { "connector": "audio.volume", "params": { "mode": "up", "step": 5 } } },
            { "id": "mic", "type": "button", "pos": { "x": 2, "y": 3, "w": 1, "h": 1 }, "label": "Mic", "icon": "mic-off",
              "props": {}, "action": { "connector": "audio.mic-mute", "params": {} } },
            { "id": "lock", "type": "button", "pos": { "x": 3, "y": 3, "w": 1, "h": 1 }, "label": "Lock", "icon": "lock",
              "props": {}, "action": { "connector": "system.lock", "params": {} } },

            { "id": "screenshot", "type": "button", "pos": { "x": 0, "y": 4, "w": 1, "h": 1 }, "label": "Screenshot", "icon": "camera",
              "props": {}, "action": { "connector": "system.screenshot", "params": { "mode": "interactive" } } },
            { "id": "clip", "type": "button", "pos": { "x": 1, "y": 4, "w": 1, "h": 1 }, "label": "PC clipboard", "icon": "clipboard",
              "props": {}, "action": { "connector": "clipboard.to-phone", "params": {} } },
            { "id": "snippet", "type": "button", "pos": { "x": 2, "y": 4, "w": 1, "h": 1 }, "label": "Paste sig", "icon": "clipboard",
              "props": {}, "action": { "connector": "clipboard.paste", "params": { "text": "Thanks,\nControllerDeck" } } },
            { "id": "script", "type": "button", "pos": { "x": 3, "y": 4, "w": 1, "h": 1 }, "label": "hello.sh", "icon": "file-terminal",
              "props": {}, "action": { "connector": "scripts.run", "params": { "script": "hello.sh" } } },

            { "id": "devserver", "type": "button", "pos": { "x": 0, "y": 5, "w": 2, "h": 1 }, "label": "Terminal → pnpm -v", "icon": "list-ordered",
              "props": {}, "action": { "connector": "flow.sequence", "params": { "steps": [
                { "connector": "terminal.new", "params": { "cwd": "~/Repositories/Controller/ControllerDeck" } },
                { "delayMs": 1000 },
                { "connector": "keys.type", "params": { "text": "corepack pnpm -v" } },
                { "connector": "keys.combo", "params": { "combo": "Enter" } }
              ] } } },
            { "id": "focuscode", "type": "button", "pos": { "x": 2, "y": 5, "w": 1, "h": 1 }, "label": "Focus Code", "icon": "app-window",
              "props": {}, "action": { "connector": "window.focus-app", "params": { "app": "com.microsoft.VSCode.desktop" } } },
            { "id": "maximize", "type": "button", "pos": { "x": 3, "y": 5, "w": 1, "h": 1 }, "label": "Maximize", "icon": "maximize",
              "props": {}, "action": { "connector": "window.action", "params": { "action": "maximize" } } }
          ]
        }
      ]
    }
  ],
  "contextRules": [],
  "settings": {}
}
```

Layout (4 columns × 6 rows):

| | col 1 | col 2 | col 3 | col 4 |
|---|---|---|---|---|
| 1 | Back (Alt+Left) | Forward (Alt+Right) | Terminal | Claude |
| 2 | VS Code | Search (Google) | GitHub search | Repos folder |
| 3 | Prev | Play/Pause | Next | Mute |
| 4 | Vol − | Vol + | Mic mute | Lock |
| 5 | Screenshot | PC clipboard → phone | Paste snippet | hello.sh |
| 6 | Sequence: terminal → `corepack pnpm -v` (2 wide) | | Focus Code | Maximize |

Every press vibrates once; a green flash means `ok`, red plus a longer vibration means an error (the error text is in the daemon log).

## 5. Checklists

### 01 Skeleton — cable, pairing, PWA
- [x] Plug in → `adb reverse --list` shows `tcp:7420 tcp:7420` within 2s. Unplug/replug → it comes back. `adb kill-server` → the watcher recovers.
- [x] A fresh phone pairs with the notification code. After reloading the page it connects without asking again.
- [x] Chrome offers "Install app"; the installed app opens full-screen.
- [x] With "keep awake" on, the screen stays on past the phone's screen timeout.
- [x] Unplug the cable: the badge shows disconnected and the grid greys out. Replug: it reconnects in under 5s.
- [x] Pull the cable halfway or by its PC end while the app is idle: within about 10 s the badge stops saying connected (or Bluetooth takes over), also when Chrome doesn't report the lost connection.
- [x] Security spot checks on the PC: `curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: evil.com' http://127.0.0.1:7420/` → `403`. `curl http://<your LAN IP>:7420/` → connection refused.

### 02/02 Keys (ydotool)
- [x] In Firefox/Chrome, open a link, then **Back** → goes back; **Forward** → goes forward.
- [ ] (Optional, via the builder later or a hand edit) a `keys.combo` tile with `Ctrl+Shift+T` reopens a closed tab; `keys.type` "hello world" types into a text editor.
- [x] `scripts/install.sh` run a second time only prints "already …" lines.

### 02/03 Apps, terminal, Claude Code, VS Code
- [x] **Terminal** → a new Ptyxis window in your home folder.
- [x] **Claude** → a terminal opens in `~/Repositories/Controller/ControllerDeck` running `claude`.
- [x] **VS Code** → VS Code opens the ControllerDeck folder, and its window comes to the front. Also when VS Code is already open with another folder.
- [x] **Repos** → Files opens `~/Repositories`.
- [x] Stopping the daemon doesn't close the windows it opened (they run in their own systemd scope).

### 02/04 Web search + prompt on the phone
- [x] **Search** → a text sheet opens on the phone. Type `fastify websocket`, Send → Google results open on the PC, the tile flashes green.
- [x] **GitHub** → same, opens a GitHub search.
- [x] Press Search and tap **Cancel** (or outside the sheet) → nothing opens on the PC, the tile goes back to idle **without** a red flash or error vibration.

### 02/05 Media + volume (needs `playerctl`)
- [x] Play something (Spotify or a YouTube tab). **Play/Pause** toggles it; **Next**/**Prev** skip.
- [x] **Vol +** / **Vol −** show the GNOME volume OSD and change by 5% (never above 100%). **Mute** toggles mute.
- [x] **Mic** toggles the microphone mute (GNOME shows the mic indicator change).

### 02/06 Sequence (needs ydotoold)
- [x] **Sequence** tile → a terminal opens in the repo, after ~1s `corepack pnpm -v` is typed and Enter runs it.
- [x] Press it twice quickly → the second press is refused (`busy`, red flash) while the first still runs.

### 02/07 System, clipboard, scripts
- [x] **Lock** → the screen locks.
- [x] **Screenshot** → GNOME's screenshot tool opens (interactive mode; the deck waits up to 130s for you to finish). The shutter and "Screenshot saved" come after you took it, not before. Close the tool with Esc → no sound, no error.
- [x] Copy some text on the PC, then **PC clipboard** → a sheet on the phone shows the text in a scrollable box. **Copy on phone** → paste it in any phone app. **Close** dismisses it.
- [x] Click into a text editor on the PC, then **Paste sig** → "Thanks,\nControllerDeck" is pasted.
- [x] **hello.sh** → a sheet shows the script's output (hostname, time, kernel). A script that runs longer than 60s is killed and the tile flashes red (the deck waits 65s for scripts).

### 03/02 Config sync
- [x] Edit a tile label in `~/.config/controllerdeck/config.json` and save → the phone updates within ~1s.
- [x] Open `http://localhost:7420` in a PC browser too (pair it as a second device). Change the layout on one → the other updates.

### 03/03 Grid editor
- [x] Phone: long-press the empty deck background (600ms) or Settings → **Edit layout** → edit mode. PC browser: the **Edit** button in the header.
- [x] Drag a tile to an empty cell (touch: hold ~200ms then drag) → it snaps to the grid. Dropping on another tile → the tile takes its place and the others shift; refused (shake, error vibration) only when they don't fit.
- [x] Resize from the bottom-right handle → green outline = fits, red = refused. With no free space next to it, it can't grow.
- [x] Drag a tile to the trash zone at the bottom → deleted. Tap a tile → the tile inspector (03/04) opens; **Delete** is at its bottom.
- [x] Tap an empty "+" cell → add a Button tile (no action yet, greyed out on the deck until you pick one in the inspector).
- [x] Page settings: change columns/rows; shrinking below existing tiles is refused and lists them.
- [x] **Discard** restores the layout; **Save** writes it (the other client updates). Tiles don't fire while editing.

### Colourful deck (no setup needed)
- [x] Open the deck: every button has its own vivid colour from what it does (no config change): Web/search blue (GitHub search graphite, YouTube red, Stack Overflow orange), keys violet, apps green, terminal teal, Claude Code coral, VS Code blue, media pink, volume/mic cyan, lock rose, screenshot purple, brightness amber, clipboard lime, scripts gold (dark text), windows indigo, sequences rainbow. Tiles without an action stay grey and dim.
- [x] Tap a button: it shrinks and brightens while pressed. On success a white ring pulses around it; on failure a red ring and a short shake; while a slow action runs it gently "breathes". In every case it keeps its colour.
- [x] Portrait and landscape both look right (colours, glow, labels readable on yellow/lime).
- [x] Turn the phone on a 6×3 page: every tile stays in its physical place, its text turns, sliders run along their long side. Add and move a tile upright, save, turn back → it is where you put it.

### 03/04–05 Build a tile in the UI (tile inspector + action picker)
Start: phone in the deck, paired. Long-press empty background (or Settings → **Edit layout**; PC browser: **Edit**).

1. **Inspector basics** — tap any tile → the "Edit button" sheet slides up (PC browser ≥1024px wide: a panel on the right, the grid stays usable).
   - [x] Change **Label** → the preview at the top and the tile behind update while you type.
   - [x] **Icon** → Choose an icon → search `terminal`, `search`, `play` (each is found) → tap one. **Emoji** tab → tap 🚀. "No icon" clears it.
   - [x] **Colour** → tap pink: the tile turns pink. **Automatic (by action)** brings the action colour back. "Other" opens a colour picker.
   - [x] **Size** → Bigger width/height: grows unless another tile or the grid edge is in the way (then the + is disabled and "Another button is in the way" shows). _(checked 2026-12-22 with simulated touches)_
   - [x] **Done** closes the sheet; **Save** in the bottom bar stores everything; **Discard** undoes all of it.
2. **Key combo** — "+" on an empty cell → Button → tap the new tile → **Choose an action** → **Keys** → **Key combo** → tap **Ctrl** and **Shift** → Key: **T** → the preview shows `Ctrl+Shift+T` → **Test on the PC** (with a browser focused on the PC a tab reopens; the button says "It worked!" or shows the error) → **Done** → **Save** → back in the deck, tap the tile.
   - [x] PC browser only: **Record from my keyboard** → press e.g. Alt+Left → the combo is filled in. (Chrome keeps a few shortcuts like Ctrl+T/Ctrl+W for itself; pick those with the chips.)
3. **App picker** — Choose an action → **Apps** → **Launch app** → the list of installed apps loads (search box when long; apps show a letter badge, see notes) → tap Firefox → Test → Save.
4. **Folder** — **Terminal** → **New terminal** → **Browse** → you start in `~`; tap folders to go in, ↑ to go up → **Use this folder** → the field shows `~/…` → Test opens a terminal there. Typing a folder that does not exist and saving → "Not saved: … Folder does not exist", the tile gets a red outline and the inspector shows "The PC refused this button".
5. **Validation** — **Web** → **Open URL** → the URL field says "Required" and **Save** is disabled (the bar explains which button needs fixing). Type `abc` → "Enter a full web address…". Type `https://example.com` → errors gone, Save enabled.
6. **Script picker** — **Scripts** → **Run script** → lists the files in `~/.config/controllerdeck/scripts` (with none: "No scripts found in ~/.config/controllerdeck/scripts…").
7. **Sequence of 3 steps** — **Flow** → **Sequence** ("Add at least one step") → **Add action** → Keys → Key combo → Ctrl + L → **Add wait** → 250 ms → **Add action** → Keys → **Type text** → `hello` → move step 3 up with ↑ → Test (focus a browser on the PC first: it selects the address bar and types hello) → Save. Tap the tile on the deck: same result.
8. **Every connector** — open each category once and check every action shows a sensible form (Media → Media control lists running players; Windows → Focus app lists open windows; System → Volume "Step" accepts 1–20 only).
- [x] After Save, the other client (PC browser / phone) shows the new tile within a second. _(checked 2026-12-22 with simulated touches)_

### 04/01–02 GNOME extension + active-window context
- [x] `gnome-extensions info controllerdeck@local` → `State: ACTIVE`. _(checked 2026-12-22 with simulated touches)_
- [x] `gdbus introspect --session --dest org.controllerdeck.Shell --object-path /org/controllerdeck/Shell` lists the interface. _(checked 2026-12-22 with simulated touches)_
- [ ] The phone shows a small line under the header with the focused PC app and title (e.g. `com.microsoft.VSCode.desktop — …`). Switching windows on the PC updates it almost instantly.
- [ ] Disable the extension (`gnome-extensions disable controllerdeck@local`) → the line says "GNOME extension not available"; enable again → it comes back.

### 04/03 Window connectors
- [ ] With VS Code open but in the background, **Focus Code** → VS Code comes to the front (it is launched if it wasn't running).
- [x] Focus any window, then **Maximize** → it maximizes. _(checked 2026-12-22 with simulated touches)_
- [ ] Other window connectors (`window.cycle-app`, `window.move-to-workspace`, `window.switch-workspace`, `window.action` with minimize/close/fullscreen) can be tried by editing the config the same way.
- [ ] With the extension disabled, window tiles flash red (`GNOME extension not active` in the log).

### 04/04 Context rules (auto page switch)
Needs the GNOME extension (04/01) and at least two pages (e.g. the "Dev" starter profile plus a page in another profile).
1. Focus VS Code on the PC. On the phone: long-press the background → **Pages** → **Rules: show a page for the focused app** → "Focused now" names VS Code → **Add rule for Visual Studio Code** → pick a page under **Show page** (e.g. *Dev › …*) → the card says "Matches the focused window" → close the sheet → **Save**.
- [x] Focus another app on the PC, then VS Code again → the phone jumps to that page (switching the profile too if the page is in another profile) within a fraction of a second. _(checked 2026-12-22 with simulated touches)_
- [x] Typing a new title in the same window (switching tabs in VS Code) does **not** move the phone again: swipe to another page, switch tabs on the PC → the phone stays. _(checked 2026-12-22 with simulated touches)_
- [x] Swipe to another page, then within 2 s focus another app and VS Code again → no switch. Wait 2 s and repeat → it switches. _(checked 2026-12-22 with simulated touches)_
- [x] Add a rule with only a **Title pattern** (e.g. `GitHub` for a browser tab) → it matches by window title (case-insensitive). _(checked 2026-12-22 with simulated touches)_
- [x] Type `([` as a title pattern → the card shows "not a valid regular expression" and **Save** says it can't be saved. _(checked 2026-12-22 with simulated touches)_
- [x] Settings → turn off **Auto-switch pages for the focused app** → focus changes no longer move this phone (other devices are unaffected). Turn it back on. _(checked 2026-12-22 with simulated touches)_
- [x] While in edit mode, focus changes never move the page being edited. _(checked 2026-12-22 with simulated touches)_
- [ ] The Rules sheet is usable in portrait, landscape (fields side by side) and in the PC browser.
- [ ] Add 4–5 rules so the list scrolls: the ✕ at the top and **Done** at the bottom stay visible in portrait and in landscape. **Done** returns to the editor; the footer says changes are saved with **Save** in the edit bar. Escape (PC) and tapping outside also close it.
- [x] Type `(a+)+$` as a title pattern → the card says nested repeats can freeze the deck, and Save is refused. _(checked 2026-12-22 with simulated touches)_

### 04/04 follow-up: when no rule matches, settle delay, auto mark
Set up a rule Spotify → Media (and, for the chain, Slack → a page in another profile). VS Code has no rule.
- [ ] Rules sheet: the bottom says **When no rule matches** with **Go back** selected and a one-line explanation. A live config without `contextFallback` behaves as Go back.
- [x] Go back: on Essentials, focus Spotify → Media; focus VS Code → back to Essentials. _(checked 2026-12-22 with simulated touches)_
- [ ] Chain: Essentials → Spotify (Media) → Slack (its page) → VS Code → Essentials (not Media).
- [x] Spotify → Media, swipe to another page yourself, focus VS Code → the phone stays where you swiped. _(checked 2026-12-22 with simulated touches)_
- [ ] **Go to page** + pick a page + Save → VS Code shows that page; Spotify still shows Media (rules win). Other phones follow the same setting but switch on their own.
- [x] **Stay** + Save → VS Code leaves the page alone. _(checked 2026-12-22 with simulated touches)_
- [x] Alt+Tab past Spotify quickly to another app → Media does not flash. Resting on Spotify switches within about a third of a second. _(checked 2026-12-22 with simulated touches)_
- [ ] Super (Activities overview) and back to the same window → no jump. Overview → a different app → that app's rule / fallback applies.
- [ ] Open a dialog in VS Code (Ctrl+O) while on Media with Go back → no jump; closing it neither.
- [ ] After an automatic switch a tiny wand + app name sits next to the page dots (portrait and landscape, not over a tile). Swipe → it disappears. Not shown in edit mode.
- [ ] Settings with VS Code focused → **Add rule for this window** → edit mode opens with the Rules sheet, a new VS Code card is in view with **Show page** focused; pick a page, Done, Save. Offline (unplug / stop the daemon) → the button is gone.
- [ ] Delete the page the "Go to page" fallback points to → Save works and the fallback is back to Go back.

### Profile per phone
Needs two devices (phone + PC browser) and two profiles.
- [ ] Phone: Settings → pick profile B. PC browser stays on profile A. Reload the phone → still B. The PC config's rev does not change (no save, no "changed elsewhere" on the other device even while it is in edit mode).
- [ ] A "Go to page" button to a page in another profile moves only that device.
- [x] Rules stay in their profile: on Daily, focus VS Code (which only Smart has a rule for) → the phone stays on Daily. On Smart it shows the Code page.
- [ ] Edit mode → Pages: the chips switch which profile this phone edits (★ marks the default). "Make B the default for new phones" + Save → a newly paired device (or one with cleared site data) opens on B.
- [ ] Delete the profile the phone is showing (from the other device) → the phone falls back to the default profile.
- [x] Edit mode → Pages → **Add page** → **Discard** → the deck shows the page you were on before editing (not page 1). _(checked 2026-12-22 with simulated touches)_
- [x] Delete a page that a "Go to page" button opens → the Pages sheet says so, the button is outlined, Save is blocked until it points elsewhere. _(checked 2026-12-22 with simulated touches)_
- [ ] Landscape edit mode with several pages: the page name is readable above the ‹ › arrows in the left rail.
- [ ] Swipe half-way and drag the mouse out of the browser window (PC) → releasing outside snaps the deck back, no half-offset strip.

### 05/01 Tile add-on registry (Settings → Add-ons)
After `corepack pnpm -r build`, **restart the daemon** (the new deck expects the daemon to send its tile types; an old daemon's catalog is ignored and the action picker stays empty).
- [ ] Buttons look and work exactly as before: colours, icons, labels, the press flash (busy → green / red), "Go to page" buttons, a button without an action is dimmed, long-press drag to reorder still works.
- [ ] Settings (status cell) → **Add-ons** → a sheet with ✕ lists **Button** with its description, a switch (on) and "N tiles in your layout". Works in portrait, landscape (two columns, ✕ always visible) and on the PC browser.
- [ ] Switch Button **off** → the deck immediately shows every button dimmed with an **Add-on off** label; tapping does nothing (no vibration, nothing on the PC). Long-press drag still reorders them. A second phone / the PC browser shows the same within a moment (it's in the config).
- [ ] With Button off: edit mode → tiles carry an "Add-on off" badge; "+" on an empty cell says every add-on is off (no Button); tapping a tile opens the inspector with a yellow note; deleting and moving still work; Save works.
- [ ] Switch Button back **on** → buttons work again; "+" lists Button with icon and description.
- [ ] Offline (unplug the cable or stop the daemon) → Settings → Add-ons shows the switches greyed out with "Connect to the PC to change add-ons."
- [ ] Optional, on the PC: put `"props": {"x": 1}` on one tile in `~/.config/controllerdeck/config.json` with an editor → the daemon log says it ignored the invalid edit, and the phone keeps the old layout. Undo the edit.

### 05/02 Status tiles
After `corepack pnpm -r build`, **restart the daemon**, then reload the app on the phone.
- [ ] Edit mode → "+" lists **Status**. Add one: it starts as CPU. Within ~2s of saving, the play deck shows "CPU N%" and it changes as the PC works (run something heavy).
- [ ] Inspector: switch source to Memory, Volume, Now playing, Clock, Focused app; for CPU/Memory/Volume try text, big number and bar. Labels and colours apply; text never overflows, also at 1×1.
- [ ] Now playing: play/pause Spotify → title, artist and the play/pause mark follow; close it → "Nothing playing".
- [ ] Volume: change the volume or mute on the PC → the tile follows within ~2s.
- [ ] Git: set source to Git repo with a folder like `/home/<you>/Repositories/Controller/ControllerDeck` → branch, a dirty dot with the change count, ↑/↓ vs upstream. `git switch` another branch → the tile changes within a second. A folder that isn't a repo shows a dimmed error. Save is off until a folder is typed.
- [ ] Tap action: give a status tile an action → tapping runs it like a button; without one, tapping does nothing. Long-press drag still moves it.
- [ ] Processes: with a Now playing tile on the page shown, `pgrep -af playerctl` shows one `playerctl metadata --follow`. Swipe to a page without status tiles, lock the phone, or enter edit mode → it's gone within a moment. Back on the page → it returns.
- [ ] Offline (unplug) → values turn to "—"; replug → they come back.

### 03/07 PC builder (PC layout, devices, import/export, history, status)
After `corepack pnpm -r build`, **restart the daemon**, then reload the app on the phone.
1. **PC browser pairing** — open `http://localhost:7420` in a desktop browser (or clear its site data) → the screen says **Pair this browser** and the name is pre-filled as **PC browser** → Show code on PC → type the code from the notification.
   - [x] On the phone the pairing screen still says **Pair this phone** / "Android phone". _(checked 2026-12-22 with simulated touches)_
2. **PC edit layout** — in the PC browser, window ≥1024px wide → Settings (status cell) → **Edit layout**.
   - [x] Left: the profile's pages (number, name, cols×rows); click one → the centre shows that page. **Pages and profiles…** opens the usual sheet. _(checked 2026-12-22 with simulated touches)_
   - [x] Centre: the grid in a phone-shaped frame with exactly the page's cols×rows (a page with more columns than rows gets a landscape frame).
   - [x] Right: "Click a button to edit it…" until you click a tile; then the inspector sits there and the grid stays usable. _(checked 2026-12-22 with simulated touches)_
   - [x] Make the window narrower than 1024px → the phone layout (bottom sheets, no page list, no frame) comes back. The phone itself looks exactly as before in portrait and landscape.
   - [x] Change a tile on the PC and **Save** → the phone updates live. _(checked 2026-12-22 with simulated touches)_
3. **Devices** — Settings → **Devices, backup and status**.
   - [x] **Paired devices** lists every device with paired / last-seen times, a green dot when connected and "this device" on the one you are using. _(checked 2026-12-22 with simulated touches)_
   - [x] On the PC: **Revoke…** next to the phone → **Revoke** → the phone drops to the pairing screen at once; pair it again and it works. _(checked 2026-12-22 with simulated touches)_
   - [x] **Revoke…** on "this device" warns it will have to pair again; **Revoke** → this browser shows the pairing screen. _(checked 2026-12-22 with simulated touches)_
4. **Status panel** — **PC status** shows adb (the phone's model; unplug → "no phone connected" after ↻), ydotoold (stop it with `systemctl --user stop ydotoold` → "not running" after ↻; start it again), GNOME extension (present / not available when disabled).
5. **Export / import**
   - [x] **Export config.json** downloads the current config. _(checked 2026-12-22 with simulated touches)_
   - [x] **Import…** a file that isn't JSON → "…: This is not a JSON file." A JSON file that isn't a config (e.g. `{}`) → "Not a valid ControllerDeck config: …". Nothing changes. _(checked 2026-12-22 with simulated touches)_
   - [x] Edit a copy of the export (add a page or delete a tile) and **Import…** it → a summary of profiles / pages / tiles now → after → **Replace config** → the deck (and the phone) show it; "Config replaced." _(checked 2026-12-22 with simulated touches)_
   - [x] Import a file with a tile whose folder doesn't exist on the PC → "Not saved: tile …: …", nothing changes. _(checked 2026-12-22 with simulated touches)_
6. **History** — the list shows the saved revs with times (newest first) → **Restore…** on an older one → the same summary → **Replace config** → the layout goes back; the history now also lists the version you just replaced, so you can undo the restore.

### 05/03 Claude Code hooks
Setup: `corepack pnpm -r build`, **restart the daemon** (it writes `~/.config/controllerdeck/hook-token`, mode 0600, on first start), then **rerun `scripts/install.sh`** (it backs up `~/.claude/settings.json` to `settings.json.controllerdeck-bak.<date>.<pid>` and adds the hook for Notification, Stop and UserPromptSubmit; needs `jq`). Restart any open Claude Code sessions so they load the hooks. Reload the app on the phone.
- [ ] `jq .hooks ~/.claude/settings.json` shows one `…/scripts/hooks/claude-hook.sh` entry under each of the three events, your other settings unchanged. Rerun `install.sh` → "already set", no new backup, no duplicates.
- [ ] Edit mode → add a Status tile → Shows **Claude Code**: the Action section gets "Switch to app" → Ptyxis (change it if you use another terminal). Save. The tile shows "Claude" / "No session" (or the latest session).
- [ ] Start a `claude` session in a project and send a prompt → the tile shows the project name and a blue "Working…". When it finishes → green "Done" and **one long vibration**.
- [ ] Ask for something that needs a permission prompt → amber "Needs input" with Claude's message and **three short vibrations**. Approve → back to Working… (on the next finished tool).
- [ ] A second session in another project → the tile follows whichever session reported last.
- [ ] Send a prompt, then press **Esc** while Claude is working → the tile turns grey "Stopped" (no vibration). Close the session (`/exit` or close the VS Code panel) → it disappears from the tile.
- [x] Reload the app or unplug/replug the cable → the tile shows the current state again **without** vibrating. _(checked 2026-12-22 with simulated touches)_
- [ ] Tap the tile → the terminal comes to the front on the PC (needs the GNOME extension).
- [ ] **Popup** (rerun `scripts/install.sh` first and restart Claude Code; `jq '.hooks.PermissionRequest, .hooks.PreToolUse' ~/.claude/settings.json` shows our entry, the PreToolUse one with `"matcher": "AskUserQuestion"`; rerun → "already set"). Ask for something that needs a Bash permission → the tile turns amber at once. Tap it → VS Code comes to the front **and** a popup shows the project, "Wants to use Bash" and the command (monospace, scrolls if long) with its description.
- [ ] Ask Claude to ask you a multiple-choice question (AskUserQuestion) → tap → the popup shows the header, question and every option with its description, as a list (not tappable).
- [x] Answer on the PC → the popup closes by itself and the tile shows Working…. Tapping the tile in Working… / Done / Stopped opens no popup. Close and ✕ close it. _(checked 2026-12-22 with simulated touches)_
- [x] `curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:7420/hooks/claude` → `401`. _(checked 2026-12-22 with simulated touches)_
- [ ] Stop the daemon (`systemctl --user stop controllerdeck`), send Claude Code a prompt → it works normally, no hook error, no delay. Start the daemon again.

### 05/04 Sliders
After `corepack pnpm -r build`, **restart the daemon**, then reload the app on the phone. Scroll needs ydotoold running; brightness needs a laptop backlight and `brightnessctl`; seek needs a player (Spotify, a browser video).
- [ ] Edit mode → "+" lists **Slider**. Add one: a 1×2 vertical volume bar. Save → the fill shows the PC volume within ~2s.
- [ ] Drag it up and down slowly → the PC volume follows smoothly; a light tick every 10% (none with vibration off in Settings).
- [x] Fling it fast top↔bottom a few times and let go → the volume lands where your finger stopped within a moment, with no trailing catch-up (no backlog). _(checked 2026-12-22 with simulated touches)_
- [x] A tap on the bar doesn't jump the volume (drags are relative). Dragging never goes past 100%. _(checked 2026-12-22 with simulated touches)_
- [x] Change the volume on the PC (keyboard keys / GNOME) → the slider follows within ~2s; mute → the readout says "Muted". _(checked 2026-12-22 with simulated touches)_
- [x] On a page with several pages: drag a **horizontal** slider sideways → the page does **not** turn; swiping on empty space still turns it. _(checked 2026-12-22 with simulated touches)_
- [x] Long-press anywhere on the slider without moving → the tile lifts and can be reordered; the volume stays the same. Moving right away slides instead. _(checked 2026-12-22 with simulated touches)_
- [ ] Inspector: switch to **Dial** → turning a finger around the dial clockwise raises the volume; the Direction choice is hidden for a dial.
- [ ] Brightness (laptop): drag → the screen dims/brightens, never fully black at the bottom. On a desktop monitor → "No backlight", dragging gives an error vibration and red flash.
- [ ] Seek: with a song playing, the thumb advances each second and the readout shows `m:ss / m:ss`; drag → the song jumps there on release (and while dragging).
- [ ] Scroll: put a vertical scroll slider next to a long web page → pull up = page scrolls up, further = faster; let go → it springs back to the middle and scrolling stops at once. Horizontal scroll slider → sideways scrolling (try a wide table).
- [ ] Scroll safety: start scrolling, then turn the phone's Wi-Fi/cable off mid-drag → the PC stops scrolling within ~2s.
- [ ] Edit mode: dragging a slider does nothing on the PC. Offline (unplug) → the slider is dimmed, drags do nothing.
- [ ] Settings → Add-ons → switch **Slider** off → the slider shows "Add-on off"; switch it back on.

### 05/05 Trackpad + keyboard
Setup: `corepack pnpm -r build`, restart the daemon, reload the app on the phone. ydotoold must be running (`systemctl --user status ydotoold`). Settings → **Add-ons** → switch on **Trackpad** and **Keyboard** (both start off). Edit mode → add a Trackpad (3×2) and a Keyboard tile → Save.
- [ ] Drag one finger on the pad → the PC pointer follows smoothly, no visible lag over the cable. Slow drags are precise; a quick flick crosses the screen.
- [ ] Hold the finger still for a second, then move again → no jump or burst. Unplug/replug the cable mid-drag → no runaway pointer when it reconnects.
- [ ] Tap → left click (and a light tick). Two-finger tap → right-click menu. Two-finger drag up/down → the page scrolls (content follows the fingers; turn off **Natural scrolling** in the tile settings → reversed). Sideways → horizontal scroll where supported.
- [ ] Long-press the pad → tick + "Holding" → drag a window or select text → lift and drag again (still holding) → tap → released.
- [ ] Long-press (Holding), then swipe the app away or pull the cable → the PC button is released (no stuck drag).
- [ ] Drags on the pad never swipe the deck page, even fast sideways ones; swiping elsewhere still changes page. Long-press on the pad never picks the tile up; long-press its title strip does (move it).
- [ ] Edit mode: the pad does nothing. Settings → Pointer speed / Acceleration change the feel after Save.
- [ ] Stop ydotoold (`systemctl --user stop ydotoold`) → move on the pad → the strip says "lost the connection to ydotoold" or "ydotoold not running" for a few seconds; start it again → works again within a couple of seconds (no daemon restart).
- [ ] Keyboard: tap the field → the phone keyboard opens; the grid doesn't squash (the page slides up). Type "hello world" + Enter → it appears in the focused PC field (gedit), the field clears.
- [x] Quick keys Esc, Tab, arrows, Ctrl+C, Backspace, Enter work in a PC editor; tapping them keeps the phone keyboard open. _(checked 2026-12-22 with simulated touches)_
- [ ] The quick keys fill the tile, with no empty space under them.
- [x] Send button: greyed out while the field is empty; with text it types into the focused PC field and clears. _(checked 2026-12-22 with simulated touches)_
- [x] Voice typing: tap the mic (allow the microphone the first time), say a short English sentence → the words appear in the field. "Didn’t catch that" every time → turn on **Mic access** in the phone's quick settings.
- [ ] Turn on **Press Enter after the text** → typing a command in a terminal runs it. With ydotoold stopped → the tile shows "ydotoold not running" and keeps the text.

### 05/06 Folders + page links

Update the PC first, then reload the app on the phone. If **Folder** or **Page link** is missing from "+", switch it on in Settings → Add-ons.

- [ ] Edit mode → "+" → **Folder**, tap it, add six tiles inside, Save. On the deck: tap the folder → they are in the same cells as in edit mode, and each one works.
- [ ] Android's **Back** (gesture and button) closes the folder, one level at a time. On a page without an open folder it leaves the app as before.
- [ ] The back arrow at the top left does the same; after using it, one Back leaves the app (no "empty" Back in between).
- [ ] Trackpad, slider, status, Claude and keyboard tiles all work inside a folder. The phone keyboard doesn't break the folder's layout.
- [ ] Swipe with a folder open → the next page; swipe back → the page, with the folder closed. A context rule that switches the page does the same.
- [x] Folder open on the phone, delete it on the PC and Save → the phone shows the page. _(checked 2026-12-22 with simulated touches)_
- [ ] Edit mode: the pencil in the bar edits the folder's own label, icon and colour; the ruler its size. Also in landscape and in the PC browser.
- [x] Long-press a tile inside a folder on the deck and drag it → the new order is still there after a reload. _(checked 2026-12-22 with simulated touches)_
- [ ] Delete a folder with tiles in it → a message says how many; Discard brings it back.
- [ ] A folder in a folder in a folder works; inside the third, "+" doesn't offer Folder.
- [ ] **Page link** to a page, and to a profile → switches, also with the cable out (and Bluetooth off).
- [ ] Delete the page a link opens → the link is marked and Save waits until it points elsewhere.

### 05/07 Sound effects
Setup: `corepack pnpm -r build`, reload the app on the phone. Turn the phone's **media** volume up (the sounds use it, not the ringer).
- [ ] Close the app fully and open it again, then tap a button → the **very first** tap already clicks.
- [ ] Settings → **Sound effects**: drag the slider and let go → one click at the new level (nothing while dragging). 10 is quiet but audible, 100 is loud.
- [ ] Drag it to 0 → the icon shows muted, and every action below is silent. Drag it up again → the preview plays. The level is remembered after a reload.
- [ ] With Spotify playing **on the phone**: the sounds don't pause it; at 0 the deck never touches it.
- [ ] A normal button clicks at once, before the PC reacts. A Status tile with a tap action clicks too; one without an action is silent.
- [ ] Screenshot button → click, then a two-part shutter once the screenshot is taken. Cancel the screenshot → no shutter.
- [ ] A failing button (e.g. a media button with no player) → click, then a low double buzz.
- [ ] Keyboard tile: quick keys and Send click. Trackpad and slider drags make no sound.
- [ ] Claude Code (on any page): finished → rising chime; needs input → three quick notes. You can tell them and the error tone apart without looking.
- [ ] Reload the app, or unplug/replug the cable, while Claude shows Done → no chime.
- [ ] Swipe to another page → a very soft tick; a swipe that snaps back → none. A context rule switching the page ticks too. Opening the app doesn't.
- [ ] Tap a button ten times fast → separate clicks, not louder and louder.
- [ ] Edit mode: moving tiles, changing pages and **Test on the PC** are silent.
- [ ] Switch to another app and let Claude finish → nothing plays.
- [ ] Vibration off in Settings → the sounds still play.

### 05/08 Voice announcements
Setup: `corepack pnpm -r build`, reload the app on the phone and tap it once (Chrome allows speech only after a tap). Media volume up. The phone needs a text-to-speech engine with English installed (Android settings → Text-to-speech).
- [ ] Settings → **Voice**: drag and let go → "Voice volume 40" once, at that loudness, in **English** (also with the phone in Hebrew). Nothing while dragging.
- [ ] **Voice type** below it lists English voices only; picking one says "Voice volume N" in that accent. Both settings are remembered after a reload.
- [ ] Drag to 0 → the icon shows muted, the picker disappears and speech stops at once; nothing below is spoken. Drag it up → the picker is back.
- [ ] Claude finishes → chime, then "Claude is done in (project)." They don't overlap.
- [x] A permission prompt → "Claude needs your permission in …". A multiple-choice question → "Claude has a question in …". Never the command, file or question itself. _(checked 2026-12-22 with simulated touches)_
- [x] Press **Esc** in Claude Code → nothing is said. _(checked 2026-12-22 with simulated touches)_
- [x] Two Claude tiles on the same page → each announcement is said once, without a stutter. _(checked 2026-12-22 with simulated touches)_
- [ ] Two sessions finishing together → one after the other. The same session changing twice quickly → the newer one is said (the older is cut off), and it is not lost.
- [ ] Screenshot button → shutter, then "Screenshot saved." Cancel the screenshot → nothing.
- [ ] A failing button (e.g. a media button with no player) → error tone, then "(label) failed." Without a label → "Action failed."
- [ ] Keyboard tile and slider errors → the tone only, no speech.
- [ ] Reload the app, or unplug/replug the cable, while Claude shows Done → nothing is said.
- [x] Sound effects at 0, Voice at 70 → no sounds, the voice speaks at once. The other way round → sounds only. _(checked 2026-12-22 with simulated touches)_
- [ ] Switch to another app while it speaks → it stops. Let Claude finish there, then come back → nothing is read out.
- [ ] Edit mode → nothing is said.
- [ ] Leave the deck open for an hour, then let Claude finish → it still speaks (no stuck queue).

### 06/02 Bluetooth link on the PC
Setup: `corepack pnpm -r build`, restart the daemon, reload the app on the phone **over the cable** (an older deck refuses the new setting). The switch is under Settings → Devices, backup and status → **Bluetooth**. The items that need the phone also need the setup in 06/04.
- [ ] The daemon log says `waiting for a phone`, and `bluetoothctl show | grep -i dc660719` finds our UUID.
- [ ] Switch it off → the UUID is gone at once, a phone on Bluetooth disconnects, and the cable still works. Switch it on → the UUID returns.
- [ ] Turn Bluetooth off in GNOME → one log line with `adapter-off`, no more after that. Turn it on again → `waiting for a phone`, and the phone can connect.
- [ ] `systemctl restart bluetooth` (asks for your password) → registered again by itself.
- [ ] Phone connected by Bluetooth: buttons, status tiles, sliders, trackpad, prompts and saving a layout all work.
- [ ] Remove the phone under Devices on the PC → its Bluetooth link closes and it shows the pairing screen.
- [ ] Hold a drag lock on the trackpad and turn Bluetooth off on the phone → the mouse button is released within about 15 s.
- [ ] `pkill -f controllerdeck/bluetooth` (kills the helper) → back within a few seconds, and the phone reconnects.
- [ ] Walk out of range and back → the phone reconnects, and isn't blocked by its old link.
- [ ] A phone or laptop that isn't paired with the PC cannot connect.
- [ ] `ss -ltnp 'sport = :7420'` still shows only `127.0.0.1`.
- [ ] Stop the daemon → no `python3` helper is left running, and the UUID is gone.

### 06/03 Bluetooth on the phone
Needs the setup in 06/04 done once. `auto`, `usb` and `bluetooth` below are **Automatic**, **Cable** and **Bluetooth** in Settings → Connection.
- [ ] No PC chosen: the cable works as before; pulled out → "Plug in the cable", plugged in → back within 5 s.
- [x] PC chosen, `auto`: pull the cable → connected again within a few seconds, no error shown. Plug it in → back on the cable within about 5 s once you let go of the screen.
- [x] Force-stop the app and open it with the cable out → it connects by itself, without a tap.
- [ ] Press a button exactly while pulling the cable (try several times) → the action never runs twice; at most the error flash.
- [ ] Buttons, status tiles, sliders, trackpad, keyboard, a prompt and the builder (edit and save) all work over Bluetooth.
- [ ] Trackpad over Bluetooth: draw circles for 10 s and stop → the pointer stops with the finger, without catching up. A click lands where the pointer is. Try a fast flick: is the distance acceptable?
- [ ] Volume slider over Bluetooth: drag fast up and down → the PC ends at the value shown.
- [ ] Claude tile on "Done": pull the cable, wait, plug it in → no sound, vibration or speech.
- [ ] Edit the layout without saving, pull the cable → the edit is still there, and saves over Bluetooth. Plug the cable in while editing → it stays on Bluetooth until you save or discard.
- [ ] Switch to another app for 1 minute and for 10 minutes, come back → connected within a few seconds.
- [ ] Walk out of range, or turn the phone's Bluetooth off → disconnected within about 15 s. Come back → it reconnects by itself.
- [ ] Revoke the phone on the PC while it is on Bluetooth → the pairing screen.
- [ ] `usb`: cable out → no Bluetooth connection. `bluetooth`: stays on Bluetooth with the cable in; with the PC away it says "Bluetooth not connected".

### 06/04 Connection settings and setup guide
Setup: `corepack pnpm -r build`, restart the daemon, reload the app over the cable. For a real first run: remove the phone on the PC and the PC on the phone, and in Chrome remove the site's Bluetooth permission.
- [ ] Settings → **Set up Bluetooth**, following only the screen → "Bluetooth works." Note every step where the text doesn't match what the phone or the PC shows.
- [ ] Force stop Chrome at step 4 and open the deck → the guide opens by itself at "Choose your PC", or at the test if Chrome already knows the PC.
- [ ] Close Chrome's list without choosing → it stays on that step and says what to do.
- [ ] **Test Bluetooth** with the cable in → "Bluetooth works." within a few seconds, and back on the cable about 5 s later. Settings → Connection is still on Automatic.
- [ ] Test with Bluetooth off on the phone → after about 25 s it says there was no answer, and the deck is back on the cable. Close the app during a test → it opens on the cable.
- [ ] Close the guide with ✕ halfway → Settings says "Continue Bluetooth setup" and continues at that step.
- [ ] Unplug the cable → the badge and Settings say "Connected by Bluetooth"; plug it in → "Connected by cable".
- [ ] Close and reopen the app without the cable → it connects by itself, also after restarting the phone.
- [ ] Bluetooth off on the phone, off on the PC, and out of range: the badge offers **Connect**, and Settings → Connection says what to check.
- [ ] Cable / Bluetooth in Settings → Connection take effect at once. Set to Cable and unplugged: "Plug in the cable", no Connect button.
- [ ] **Choose again** opens Chrome's list; closing it changes nothing.
- [ ] On the PC: Devices, backup and status shows the Bluetooth state (turn Bluetooth off in GNOME and refresh), and "By Bluetooth" or "By cable" for the phone. Settings has no Connection section there.
- [ ] Turn the switch off from the phone while it is on Bluetooth → it warns first, disconnects without an error, and the cable works. The same from the PC.
- [ ] Music on Bluetooth headphones doesn't stutter while the deck is connected by Bluetooth.
- [ ] A phone that never set up Bluetooth: nothing new except the Connection section in Settings.

### 09/01 Session details (Claude Code)
Setup: `corepack pnpm -r build`, **restart the daemon**, then reload the app on the phone **over the cable** (an older deck refuses the new fields, and its Claude tile stops updating). Then run `scripts/hooks/install-claude-hooks.sh` (part of `scripts/install.sh`; it needs no sudo) and restart open Claude Code sessions, in VS Code with **Developer: Reload Window**. The deck only shows the state so far; the tiles for the rest come in 09/03.
- [ ] `jq .hooks ~/.claude/settings.json`: `PreToolUse` has two entries of ours, one with `"matcher": "AskUserQuestion"` and one with `"async": true`. Your other hooks are unchanged. Run the installer again → "already set".
- [ ] The Claude tile, its vibration, sound, voice and popup work as before (05/03).
- [ ] Ask Claude for a background subagent and to end its turn → "Working in the background", without vibration, sound or voice. When it is finished and Claude has answered → "Done" with all three.
- [ ] Ask Claude to start a dev server in the background and end its turn → "Done" at once, with vibration, sound and voice. The sheet still lists the server.
- [ ] Ask for two subagents at once, one of which needs a permission → "Needs input", and the message names the subagent's type. It stays while the other one goes on working, and goes back to "Working…" after you answer.
- [ ] While a background subagent works, let Claude ask you a question → it stays "Needs input" until you answer.
- [ ] Turn off the network and send a prompt → after Claude's retries, "Stopped on an error". The next prompt → "Working…".
- [ ] Context, with 09/03 or by reading the `claude` value from the daemon: within 3 points of what VS Code shows. If not, write the reason in the spec.
- [ ] A task with about 200 tool calls feels as fast as before the new hook. Compare the same task with and without the `"async": true` entry.

### 09/02 Plan usage (Claude Code)
Setup: `corepack pnpm -r build` and **restart the daemon**. The tiles come with 09/03, so do these checks together with those.
- [x] The two percentages and reset times match `/usage` in VS Code at the same moment.
- [ ] After a day of use: no extra session on the phone, in Claude Code's session list (`claude --resume`) or in VS Code.
- [ ] Leave the tile open for several hours without using Claude: the percentages don't rise.
- [ ] With the app closed: `for i in $(seq 600); do pgrep -af disableAllHooks; sleep 1; done` prints nothing for 10 minutes, so the daemon started no `claude`.

### 09/03 Claude tiles and detail sheet
Setup, **in this order**: `corepack pnpm -r build`, **restart the daemon**, then reload the app on the phone over the cable. A daemon from before 09/02 closes the connection as soon as the phone asks for the plan usage, and the phone would connect and be closed again and again. An app that isn't reloaded shows status tiles that stand still.

Add Status tiles in edit mode and choose "Claude context", "Claude usage", "Claude agents", "Claude activity" and "Claude tokens".
- [ ] The Claude Code tile you had looks as before, and its tap, vibration, sound, voice and popup work as before. With new Claude tiles on the same page it still vibrates only once.
- [x] The new tiles are easy to read at 1×1, with the phone sideways and upright.
- [ ] Ask Claude for two subagents → "2 working", then "1 working, 1 done", then "2 done". The times in the sheet count up.
- [ ] Tap a new tile without an action → the sheet. With an action → only the action.
- [ ] Open the sheet with a new tile while Claude asks something, and answer on the PC → it stays open. Open it with the Claude Code tile → it closes.
- [ ] Two projects at once: one button for each, a dot on the one that needs input. Close one session while its sheet is open → "This session has ended."
- [ ] Set a tile's Session to a project, then work in another one → the tile stays with its project.
- [x] Usage: the same numbers as `/usage` in VS Code (see 09/02).
- [ ] With TalkBack, a tile with a bar reads "Context, 62 percent".

### 09/04 Alerts (Claude Code)
Setup: `corepack pnpm -r build`, then reload the app on the phone. The daemon doesn't need a restart. Tap the deck once: before that, Chrome allows no vibration, sound or voice. Turn the phone's media volume up.

**Test values through the hook route.** They make a session "Test" on the phone and don't touch Claude Code. In the repo folder on the PC:
```bash
t() { printf '{"session_id":"alert-test","cwd":"/x/Test","hook_event_name":"%s"%s}' "$1" "${2:-}" | scripts/hooks/claude-hook.sh; sleep "${3:-3}"; }
t UserPromptSubmit                                      # nothing (the session appears)
t Stop                                                  # done
t UserPromptSubmit; t PermissionRequest ',"tool_name":"Bash","tool_input":{"command":"ls"}'   # needs input
t UserPromptSubmit; t StopFailure ',"error":"server_error"'                                   # error
t UserPromptSubmit; t StopFailure ',"error":"rate_limit"'                                     # stopped by the plan limit
t UserPromptSubmit
for i in 1 2 3 4 5; do t SubagentStart ",\"agent_id\":\"a$i\",\"agent_type\":\"Explore\"" 0; done; sleep 1
for i in 1 2 3 4 5; do t SubagentStop ",\"agent_id\":\"a$i\",\"agent_type\":\"Explore\"" 0; done; sleep 3   # one tick
t SessionEnd                                            # removes the session
```
- [ ] Done: one long vibration, rising chime, "Claude is done in Test." Needs input: three pulses, three quick notes, "Claude needs your permission in Test." Both as before.
- [ ] Error: two short pulses and a long one, low double buzz, "Claude stopped with an error in Test." With `rate_limit`: the same, but "Claude stopped. The plan limit is reached."
- [ ] Five subagents: one very short vibration and one soft tick, about 2 s after the first one finished. No voice.
- [ ] All of it also on a page without a Claude tile, and only once on a page with several.
- [ ] Two real sessions: one waits for you while you work in the other → it still alerts.
- [ ] Settings → **Claude alerts**: turn each switch off and send its test value → silent, while the others still alert. The switches are remembered after a reload.
- [ ] In edit mode, and with another app in front: nothing, and nothing afterwards either.

**The three limit alerts can't be sent this way:** 80%, 95% and "has reset" come from Claude Code's own `/usage`, not from a hook. They need the real limit.
- [ ] A limit that is at 80% or more when you first open this version alerts once, after your first tap: two medium pulses, two soft falling notes, "Weekly limit at 80 percent." From 95%: two long pulses, the same fall twice and louder, "… at 95 percent."
- [ ] Reload the app → it isn't repeated.
- [ ] A 5 hour limit that is full, with the app open and in front when it resets → a short vibration, a soft tick, "The 5 hour limit has reset."
- [ ] Turn off the plan limit switch, on a page without a usage tile and with the detail sheet closed: `for i in $(seq 600); do pgrep -af disableAllHooks; sleep 1; done` prints nothing for 10 minutes.

### 09/05 Answering Claude from the phone
**First, in VS Code** (5 minutes, no phone needed). It wasn't possible to try this without VS Code's window. Make an empty folder with these two files, open it in VS Code and trust it:
- `hook.sh` (`chmod +x`): `#!/bin/bash`, then `cat >/dev/null; for i in $(seq 120); do [ -e allow ] && { rm allow; echo '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}'; exit; }; sleep 1; done`
- `.claude/settings.json`: `{"permissions":{"ask":["Bash"]},"hooks":{"PermissionRequest":[{"hooks":[{"type":"command","command":"\"$CLAUDE_PROJECT_DIR\"/hook.sh"}]}]}}`

- [ ] Ask Claude: "Run with Bash: touch one.txt" → VS Code shows its prompt at once. Allow it there → Claude goes on at once.
- [ ] "Run with Bash: touch two.txt", don't answer, and run `touch allow` in that folder → VS Code's prompt goes away and `two.txt` is there.

If one of these fails, don't run the hook installer again (or remove `claude-ask.sh` from `~/.claude/settings.json`). Reading on the phone works without it.

Setup, **in this order**: `corepack pnpm -r build`, **restart the daemon**, reload the app on the phone over the cable (an old daemon closes the connection when the sheet asks for a request). Then run `scripts/hooks/install-claude-hooks.sh` and restart open Claude Code sessions, in VS Code with **Developer: Reload Window**.
- [ ] Before turning it on: let Claude ask for a permission and open the sheet → the complete command, no buttons, "Answer on the PC".
- [ ] Settings → "Answer Claude from this phone" → the PC shows a code and what it allows. A wrong code → "4 attempts left". The right one → on, and "May answer Claude" in Devices.
- [ ] A permission, Allow from the phone: a short tap does nothing, holding it does → the prompt on the PC goes away and Claude goes on.
- [ ] Deny from the phone → Claude says that it was denied.
- [ ] A question with several choices, answered on the phone → Claude has the right answer.
- [ ] A permission, answered on the PC with the sheet open → it goes away on the phone.
- [ ] Pull out the cable while a request is open → the PC's prompt still works.
- [ ] A request from a subagent → the sheet names it.
- [ ] Turn it off on the phone → no code, and the buttons are gone from an open request.

### 09/06 All Claude sessions in one list
Setup, **in this order**: `corepack pnpm -r build`, **restart the daemon**, then at once reload the app on the phone **over the cable**. Until the reload, an older app refuses the new fields and its Claude tiles stand still. No hook has to be installed again. If "Claude sessions" is missing from "+", switch it on in Settings → Add-ons. After the restart a session appears with its next event, so send a prompt in each.

- [ ] Two real sessions in VS Code in the same project: both are in the list with the names VS Code shows (a new one is "Controller" until Claude has named it), and a tap opens the right one.
- [ ] Let one ask for permission while the other works: it moves to the top as "Needs input" and stays there. Both alert.
- [ ] With two sessions, the voice says the title: "Claude is done: Fix login bug." Switch off Settings → Voice → **Say session titles** → "Claude is done in Controller."
- [ ] Close VS Code while a session works → it leaves the list, or says "No news" after 30 minutes.
- [ ] Swipe the page with a finger that starts on a row → the page turns and nothing opens. Hold a row → the tile is picked up as usual.
- [ ] The tile at 2×1, 2×2 and 4×3, with the phone upright and turned: no row is cut in half.
- [ ] With TalkBack, a row reads "Phone controller, needs input, 2 minutes".

### 07/01 Platform layer
Nothing should look or work differently, except for actions the PC can't do. Reload the deck over the cable first: an old deck refuses the new catalog. A phone that uses Bluetooth needs the cable once.

- [ ] The checklists of 02 and 04 above still pass, and the trackpad, the sliders, the status tiles and Bluetooth work.
- [ ] `gnome-extensions disable controllerdeck@local`: within about a second the window buttons on the phone are dimmed. Pressing one shows "GNOME extension not active". `gnome-extensions enable controllerdeck@local`: they are back, without a reload.
- [ ] Locking the PC dims the window buttons too (GNOME switches extensions off on the lock screen); unlocking brings them back.
- [ ] `systemctl --user stop ydotoold` (with a unit from before 07/02, also `rm "$XDG_RUNTIME_DIR/.ydotool_socket"`): within about 5 seconds the key buttons are dimmed, and a sequence with a key step starts nothing. `systemctl --user start ydotoold` brings them back.
- [ ] Edit layout → a dimmed button: the inspector says why, and the button can be changed, moved and saved. In the action picker such actions are last in their group and can't be picked.
- [ ] Settings → Devices, backup and status: "PC status" lists what is missing, for example "Brightness: brightnessctl is not installed".
- [ ] Restart the daemon while something is missing: the layout is still there, and there is no new `config.invalid…` file in `~/.config/controllerdeck`.

### 07/02 Installer and other GNOME distributions
Reload the deck over the cable first: the settings and the "PC status" list have new fields.

On the Fedora PC:
- [ ] `scripts/install.sh` lists only what is missing (`brightnessctl`, if you never installed it) and asks once. Answer `n`: it says that nothing was changed. `--no-packages` skips the packages.
- [ ] Answer `y`. It ends without an error, and `systemctl --user status ydotoold` is active. The first run updates that unit and restarts it once.
- [ ] Run it again: only "already …" lines, no question and no sudo password.
- [ ] Keys and the trackpad work. After `systemctl --user stop ydotoold` the file `$XDG_RUNTIME_DIR/.ydotool_socket` is gone, and the key buttons dim. Start it again.
- [ ] After the next login: maximize, press again to restore, minimize, full screen, close, and moving to a workspace.
- [ ] Settings → Devices, backup and status → Terminal: it offers the installed terminals. Pick another one, press a terminal button and a Claude button: they open in it, in the right folder. Set it back to Automatic.
- [ ] Press a VS Code button 10 times, closing VS Code each time: the folder opens every time.

On another distribution (a real installation or a virtual machine; the phone can be a browser on it):
- [ ] `scripts/install.sh`, log out and in, `gnome-extensions enable controllerdeck@local`, then the checklists of 01, 02 and 04.
- [ ] Ubuntu 24.04: key and trackpad buttons are dimmed and say why; everything else works.
- [ ] Ubuntu 26.04: the script says at the end that the distribution's own `ydotool.service` is on too, and how to turn it off. Its package also tells you to join the `input` group: don't, ControllerDeck doesn't need it and every program of yours could then read the keyboard.
- [ ] A phone without permission for USB: "PC status" names the package with the rules.

### 07/03 KDE Plasma
On the GNOME PC, reload the deck over the cable first (window ids changed in the protocol):
- [ ] Window buttons, "Focused now" and the context rules work as before.

On Plasma 6 with Wayland (a real installation or a virtual machine; the phone can be a browser on it):
- [ ] `scripts/install.sh` says "KDE Plasma needs nothing installed for window actions". Log out and in, then start the daemon.
- [ ] The checklists of 02 and 04 above pass, without the parts about the GNOME extension.
- [ ] Focus an app while another one is full screen: it comes to the front.
- [ ] A rule made with the "Use current window" button turns the page.
- [ ] `kwin_wayland --replace`: the window buttons dim, and the focused app is back within 5 seconds.
- [ ] Lock the PC: the window buttons dim and say "The PC is locked". Unlock: they are back.
- [ ] Screenshot, mode `screen`: a new `ControllerDeck-….png` is in Pictures, and the button is green only then. Screenshot, mode `interactive`: cancel it, and the phone stays silent.
- [ ] Turn "Do not disturb" on and pair a phone: the code still appears, and stays.
- [ ] `systemctl --user stop controllerdeck` (or Ctrl+C), then `busctl --user call org.kde.KWin /Scripting org.kde.kwin.Scripting isScriptLoaded s controllerdeck-watcher` answers `b false`.

### 07/04 Sway and Hyprland
Reload the deck over the cable first: an old deck refuses the new catalog.

On the Fedora PC with GNOME nothing should change:
- [ ] Pairing and "Answer Claude from this phone" still show a notification, and the phone doesn't mention a terminal.
- [ ] Maximize, minimize, lock and both kinds of screenshot work. There is no "Lock command" in Settings → Devices, backup and status.

On a real installation or a virtual machine with Sway, and again with Hyprland (`hyprctl version`). The phone can be a browser on it. Install `foot`, `grim`, `slurp`, `swaylock` and `mako`, and start the daemon as the README says:
- [ ] Focus another window: the phone follows within half a second, and a page rule for that app works.
- [ ] Window buttons: focus an app, cycle, full screen, close, move to workspace 4, switch to workspace 4 (press it twice: it stays there).
- [ ] A minimize button is dimmed, and a press says "Not available on Sway". The inspector shows "Minimize (not available)", and a new button doesn't offer it.
- [ ] Restart the desktop while the daemon runs: the buttons dim and come back within a few seconds.
- [ ] Screenshot of an area: select one, and it is saved in the pictures folder. Press Escape instead: no "saved". Remove `slurp`: the button is dimmed and says what to install.
- [ ] Lock: the screen locks, and stays locked when you stop the daemon. Unlock. On Hyprland do it with `hyprlock` too (Settings → Devices, backup and status → Lock command), also without its config file: the phone must not say that it locked.
- [ ] Stop and remove `mako`, start the daemon in a terminal and pair: the phone says to look at the terminal, and the code is there. The same for "Answer Claude from this phone".
- [ ] Start the daemon without a terminal, still without `mako`: the phone says that the PC could not show the code, and what to do. `journalctl --user` doesn't have the code.

## 6. Troubleshooting

| Symptom | Fix |
|---|---|
| `pnpm: command not found` | Use `corepack pnpm …` (corepack ships with Node 22). Don't install pnpm globally. |
| Key tiles (Back/Forward/Sequence/Paste sig) flash red, log says `ydotoold not running` | `systemctl --user status ydotoold`. If it's inactive: `systemctl --user enable --now ydotoold`. If it fails with permission denied on `/dev/uinput`, check `getfacl /dev/uinput` lists `user:<you>:rw`. If not, re-run `scripts/install.sh`; if it still isn't there, log out and back in once (the ACL is applied to the user at the active seat). |
| Log says `ydotool not installed` | `scripts/install.sh`. |
| `ydotool is too old (needs 1.x)` | Ubuntu 24.04 to 25.10 and Debian 12 only have 0.1.8. Build 1.x (https://github.com/ReimuNotMoe/ydotool#build), `sudo make install`, then `scripts/install.sh` again. |
| "PC status" says `adb: no permission to use the phone` | Install the package it names (Debian, Ubuntu: `android-sdk-platform-tools-common`; Arch: `android-udev`) and plug the phone in again. |
| Window tiles flash red, `GNOME extension not active`; the context line says "GNOME extension not available" | `gnome-extensions info controllerdeck@local`. If it's not listed: run `scripts/install-extension.sh` and **log out and back in**. If it's listed but disabled: `gnome-extensions enable controllerdeck@local`. Errors: `journalctl --user -b /usr/bin/gnome-shell \| grep -i controllerdeck`. |
| On KDE, window tiles say `KWin does not answer` or `Window actions need Plasma 6` | `echo $XDG_SESSION_TYPE $KDE_SESSION_VERSION` must print `wayland 6`. Errors: `journalctl --user -b \| grep -i kwin`. |
| On KDE, `Another ControllerDeck is running` | Two daemons run in this session. Stop one. |
| Daemon won't start: `EADDRINUSE 127.0.0.1:7420` | Something already uses the port — usually another daemon (the systemd unit or an old terminal). `ss -ltnp 'sport = :7420'` shows the PID; stop it (`systemctl --user stop controllerdeck`, or Ctrl+C in the other terminal). |
| Phone can't open `localhost:7420` | `adb devices` must show `device`. `adb reverse --list` must show 7420; if not, `adb reverse tcp:7420 tcp:7420` by hand and check the daemon log for adb errors. |
| Bluetooth: Chrome's list says "No compatible devices found" | Force stop Chrome (phone Settings → Apps → Chrome) and open the deck again. Still empty: Bluetooth was turned on in ControllerDeck after pairing, or the pairing was dropped. Remove the phone on the PC and the PC on the phone, then pair again. |
| Bluetooth: the PC disappears from the phone's paired devices right after pairing | Both sides started a pairing. Remove the phone on the PC, then pair again, starting on the phone only. |
| The phone's sound plays from the PC | Phone → Bluetooth settings → gear next to the PC's name → turn off Audio and Calls. Don't unpair. |
| Bluetooth: "two packages are missing" | `scripts/install.sh` installs them. The daemon notices within 30 s. |
| "Bluetooth not connected" although the cable is in | The phone is set to Bluetooth only. Settings → Connection → Automatic. |
| "Plug in the cable once to update the app" | The app on the phone is older than the daemon, and updates come only over the cable. Plug it in and wait a few seconds. |
| No pairing notification | Check Do Not Disturb. On a desktop without a notification service, install one (`mako`), or start the daemon in a terminal: the code appears there. It is never in the log. |
| Media tiles flash red | `scripts/install.sh` installs `playerctl`. Make sure something is playing (`playerctl -l` lists players). |
| Clipboard tiles flash red when running as a service | `systemctl --user show-environment \| grep WAYLAND_DISPLAY` must print a value; see section 2. |
| Script tile: `script not found` / not executable | The file must be in `~/.config/controllerdeck/scripts/`, executable (`chmod +x`), and named exactly as in the tile. |
| My config edit didn't show up | The daemon log says `ignoring invalid external config edit` with the reason (bad JSON, overlap, unknown connector, missing folder…). |
