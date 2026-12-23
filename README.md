# ControllerDeck

**Turn an Android phone into a programmable stream deck for your Linux desktop.**

![ControllerDeck on an Android phone in a stand beside a laptop](docs/images/controllerdeck-setup.png)

ControllerDeck shows a grid of buttons on your phone that control your PC: switch apps, open
Claude Code in a project, search the web, control media, paste snippets, move windows between
workspaces, and more. The phone connects over a USB cable, and the deck follows what you are
doing: focus Spotify and it switches to your media page, go back to your editor and it returns.

> **Status:** alpha, a personal project under active development. It targets
> **GNOME on Wayland** and **Android (Chrome)**. Fedora is what it is used on every day; see
> [Supported distributions](#supported-distributions) for the others and for KDE Plasma, and
> [Sway and Hyprland](#sway-and-hyprland).

---

## Highlights

- **Works over USB.** The daemon listens only on `127.0.0.1`. `adb reverse` carries the
  connection over the cable, so nothing is exposed on Wi-Fi or the LAN.
- **Bluetooth as well, if you want it.** Off by default. Once set up, the deck moves to Bluetooth
  when you unplug the cable, and back when you plug it in.
- **No free-form shell, by design.** Buttons pick from a catalog of typed actions. The daemon
  validates every parameter and starts processes with argv arrays (`shell: false`). The only way
  to run your own code is a script you place in `~/.config/controllerdeck/scripts/`.
- **Pairing and device tokens.** A new phone pairs with a 6-digit code shown as a desktop
  notification. The PC stores only a hash of each device token.
- **Edit on the phone.** Long-press to rearrange tiles like a home screen. Set label, icon,
  colour and action in an inspector, with forms generated from each action's schema. It works in
  portrait and landscape.
- **Profiles and pages.** Swipe between pages, add "Go to page" buttons, and keep separate
  profiles. Each phone remembers its own profile and page.
- **Context rules.** Switch the page automatically when an app gains focus, with a fallback:
  _go back_, _go to a page_, or _stay_ when no rule matches.
- **Live sync.** The config lives on the PC and edits show up on every connected device right
  away. The daemon keeps the last 20 versions for undo.
- **PWA.** It installs to the home screen and runs full screen. It keeps the screen awake, gives
  vibration feedback, and reconnects on its own when you replug the cable.

## Actions

| Category      | Actions                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Keys**      | Key combo (e.g. `Alt+Left` = Back), type text (via `ydotool`)                                                      |
| **Apps**      | Launch any installed app (picked from its `.desktop` file)                                                         |
| **Terminal**  | New terminal in a folder                                                                                           |
| **Dev**       | Open Claude Code in a project, open a folder in VS Code                                                            |
| **Web**       | Open URL, web search (Google, GitHub, Stack Overflow, YouTube, MDN, npm), with a per-button browser choice         |
| **Windows**   | Switch to app, cycle an app's windows, maximize, minimize, close, full screen, move to workspace, switch workspace |
| **Media**     | Play/pause, next, previous, volume, mute, microphone mute                                                          |
| **System**    | Lock screen, screenshot, brightness, desktop notification                                                          |
| **Clipboard** | Paste a snippet (or just press paste), send the PC clipboard to the phone                                          |
| **Files**     | Open a folder                                                                                                      |
| **Scripts**   | Run a named script from your scripts folder and show its output on the phone                                       |
| **Flow**      | Sequence (steps with delays), go to page or profile                                                                |

## How it works

```
┌──────────────────────┐   ws://localhost:7420    ┌──────────────────────────────┐
│  Phone (Chrome PWA)  │ ───── adb reverse ─────▶ │  Daemon  (127.0.0.1:7420)    │
│  deck + builder      │      over USB cable      │  Node 22 · Fastify · zod     │
└──────────────────────┘                          └──────┬──────────┬────────────┘
                                                         │          │
                                     D-Bus               │          │  argv-only spawn
                           ┌─────────────────────────────┘          └─────────────────┐
                           ▼                                                          ▼
              GNOME Shell extension                               ydotoold, gio, gtk-launch,
              (focused window, window control)                    playerctl, wpctl, wl-copy, …
```

| Package             | What it is                                                                            |
| ------------------- | ------------------------------------------------------------------------------------- |
| `packages/protocol` | Shared zod schemas for WebSocket messages, the config and the action catalog          |
| `apps/daemon`       | Fastify server: auth and pairing, adb watcher, config store, connectors, D-Bus client |
| `apps/deck`         | React 19 + Vite + Tailwind PWA: the deck and the on-phone builder                     |
| `gnome-extension`   | GJS extension exposing `org.controllerdeck.Shell` over D-Bus                          |
| `scripts`           | Installer (packages, udev rule, `ydotoold` user unit, extension), systemd units       |

## Requirements

- A Linux distribution with **systemd** and **GNOME Shell 46 to 51 on Wayland**, see
  [below](#supported-distributions). KDE Plasma 6 on Wayland and [Sway or Hyprland](#sway-and-hyprland)
  are new and hardly tested
- **Node.js 22+** and **pnpm** (via `corepack`)
- An Android phone with USB debugging enabled
- Optional, for Bluetooth: Chrome 138+ on the phone and a Bluetooth adapter in the PC
- Optional, per action: VS Code (`code`), Claude Code (`claude`), and a terminal: Ptyxis, GNOME
  Terminal, GNOME Console, Konsole, Alacritty, kitty, foot, Ghostty or xterm

The setup script installs the rest: `ydotool` 1.x (keys and trackpad), `adb`, `playerctl`, `wpctl`,
`brightnessctl`, `wl-clipboard`, `notify-send`, `jq`, `curl` and two Python packages for Bluetooth.

### Supported distributions

| Distribution | GNOME | Keys and trackpad                                | Tested (December 2026)   |
| ------------ | ----- | ------------------------------------------------ | ------------------------ |
| Fedora 44    | 50    | Yes                                              | On a real PC and a phone |
| Ubuntu 26.04 | 50    | Yes                                              | In a container only      |
| Ubuntu 24.04 | 46    | No: its `ydotool` is too old, build 1.x yourself | In a container only      |
| Debian 13    | 48    | With backports turned on                         | In a container only      |
| Arch         | 51    | Yes                                              | In a container only      |

"In a container" means: the setup script, the window actions in GNOME Shell without a screen, and
the terminals. Not tested there: a real login, real key presses, sound, Bluetooth and a phone.

**KDE Plasma 6 on Wayland** works without an extension: the daemon controls windows through KWin.
Tested in containers only (Plasma 6.8 on Fedora 44, 6.3 on Debian 13): window actions, the active
app, clipboard, volume and locking. Taking a screenshot, keys and a phone were not tested there.
Plasma 5 and X11 are not supported.

On another distribution the setup script lists the commands that are missing, and sets up the rest.

### Sway and Hyprland

| Desktop              | Tested (December 2026)                                                       |
| -------------------- | ---------------------------------------------------------------------------- |
| Sway 1.12            | In a container only, without a screen: windows, lock, screenshots, pairing   |
| Hyprland 0.54 – 0.57 | **Not run yet.** Written from its source, and tested with an imitation of it |

Window actions and switching pages by the active app work without an extension. These desktops have
no minimize and maximize, so such buttons are dimmed. They also leave some things to other programs:

- **Screenshots:** `grim` and `slurp`. The setup script offers them.
- **Lock:** `swaylock`, or on Hyprland also `hyprlock` (it needs a config file of its own). With both
  installed, choose one in **Settings → Devices, backup and status → Lock command**.
- **Pairing codes:** a notification service such as `mako`. Without one, start ControllerDeck in a
  terminal: the code appears there. It is never written to the log, so a daemon that was started in
  another way can't show it.

To start ControllerDeck with **Sway**, add this to `~/.config/sway/config`, with your own path. The
first line tells systemd about the screen, for the notification service and the apps you start:

```
exec systemctl --user import-environment WAYLAND_DISPLAY DISPLAY SWAYSOCK XDG_CURRENT_DESKTOP
exec node ~/Repositories/Controller/ControllerDeck/apps/daemon/dist/main.js
```

With **Hyprland**, which passes those variables on by itself, start the same `node` command from its
config. The service under [Run at login](#run-at-login-optional) works only if your setup starts
`graphical-session.target`, which plain Sway and Hyprland don't.

## Getting started

```bash
# 1. Build
git clone https://github.com/Assaviv/ControllerDeck.git
cd ControllerDeck
corepack pnpm install
corepack pnpm -r build

# 2. System setup: packages, uinput udev rule (uaccess), ydotoold user service, GNOME extension.
#    It shows what it will install and asks once.
./scripts/install.sh

# 3. GNOME only: log out and back in, once, then switch the extension on
gnome-extensions enable controllerdeck@local

# 4. Run the daemon
node apps/daemon/dist/main.js
```

Then connect the phone:

1. Plug in the phone over USB and accept the "Allow USB debugging?" prompt. The daemon sets up
   `adb reverse tcp:7420 tcp:7420` automatically.
2. Open **`http://localhost:7420`** in Chrome on the phone.
3. Enter the 6-digit pairing code shown in the desktop notification (or in the terminal, if the PC
   shows no notifications).
4. Optional: _Add to Home screen_ to install it as a full-screen app.

The first run creates a starter **Dev** profile: Back/Forward, terminal, Claude Code, search,
VS Code, media, lock and screenshot.

### Connect by Bluetooth (optional)

Set the phone up over the cable first; app updates need the cable too. Then open **Settings →
Set up Bluetooth** on the phone and follow the steps:

1. **Allow Bluetooth connections** in ControllerDeck. This has to come before pairing.
2. **Pair** the phone and the PC in their Bluetooth settings. Start on the phone only. If they were
   paired before, remove the pairing on both first.
3. Turn off **Audio** and **Calls** for the PC in the phone's Bluetooth settings. Otherwise the
   phone's sound plays from the PC.
4. **Force stop Chrome** and open the deck again. The guide continues there.
5. **Choose your PC** in Chrome's list. This is skipped if Chrome already knows it.
6. **Test** it. After that you can unplug the cable.

**Settings → Connection** shows the connection in use and lets each phone choose _Automatic_,
_Cable_ or _Bluetooth_. To turn Bluetooth off for all phones, use **Settings → Devices, backup and
status**. If something doesn't work, see the troubleshooting table in
[`context/TESTING.md`](context/TESTING.md).

### Run at login (optional)

```bash
cp scripts/systemd/controllerdeck.service ~/.config/systemd/user/
# edit ExecStart if the repo is not at ~/Repositories/Controller/ControllerDeck
systemctl --user daemon-reload
systemctl --user enable --now controllerdeck
```

## Configuration

| Path                                    | Contents                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------- |
| `~/.config/controllerdeck/config.json`  | Profiles, pages, tiles and context rules (written atomically, hot-reloaded) |
| `~/.config/controllerdeck/devices.json` | Paired devices (token hashes only)                                          |
| `~/.config/controllerdeck/scripts/`     | Executable scripts available to the **Run script** action                   |

You normally edit everything from the phone. Hand edits to `config.json` are validated and pushed
to connected devices. The port can be changed with `CONTROLLERDECK_PORT` (default `7420`).

## Security model

- **Loopback only.** The daemon binds to `127.0.0.1`. The phone reaches it only through the
  authorized adb tunnel, or over Bluetooth if you turn that on.
- **Bluetooth is off by default.** When it is on, only a device paired with the PC can connect, and
  it still needs a ControllerDeck device token.
- **DNS-rebinding and cross-site protection.** Requests are refused unless `Host` is
  `localhost:7420` or `127.0.0.1:7420`. `Origin` is checked on the WebSocket upgrade and on
  state-changing HTTP calls.
- **Authentication.** Every connection must present a paired device token. Pairing needs a code
  shown on the PC's screen.
- **Catalog-only execution.** No command strings travel over the wire. Parameters are validated
  against each connector's schema, and scripts are resolved by name inside the scripts folder
  only (no path traversal).
- **Least privilege for input.** Keyboard injection uses a `uaccess` udev rule for
  `/dev/uinput`, not membership in the `input` group, which would let any of your processes read
  every keyboard.

## Development

```bash
corepack pnpm -r build   # build all packages
corepack pnpm test       # vitest: protocol, daemon and deck (600+ tests)
corepack pnpm lint       # eslint + prettier --check
corepack pnpm format     # prettier --write
```

Tests never touch the real desktop: process spawning, D-Bus and the config directory are mocked
or redirected.

Design notes, feature specs and progress tracking live in [`context/`](context/):

- [`context/PLAN.md`](context/PLAN.md): architecture and milestones
- [`context/STATUS.md`](context/STATUS.md): what is done and what is next
- [`context/TESTING.md`](context/TESTING.md): manual test checklist for the phone and the PC

## Roadmap

- PC layout for the builder, a paired-devices screen, config import and export
- Tile add-ons: live status tiles (clock, CPU/RAM, now playing, git), sliders and dials, a
  trackpad and keyboard, folders
- Claude Code hooks: a tile that shows when Claude needs input or is done, and vibrates the
  phone

## License

No license has been chosen yet. All rights reserved.
