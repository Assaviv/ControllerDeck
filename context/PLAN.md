# ControllerDeck — High-level plan

Progress: [STATUS.md](STATUS.md) · Specs: [feature-specs/](feature-specs/)

## Context
An Android phone becomes a programmable "stream-deck" for the Linux PC: a grid of tiles that perform actions such as forward/back, open Claude Code, new terminal, Google search, media, window control, and more. Users build tiles from a **catalog of built-in connectors** with typed form fields. There is no free-hand shell. Scope is personal: one Fedora PC running **GNOME on Wayland** (`adb`, Node and Python are installed), and Android only. The project is empty; this plan defines the protocol, the UI and the backend.

Decisions made: Android only · a PWA (it covers wake-lock, vibration and full-screen) · a TypeScript/Node daemon · my PC only · the GNOME extension in v1 · every tile type built as an add-on · the builder runs on the phone and on the PC · catalog-only execution.

---

## 1. Transport & Security (USB cable)

```
[Phone Chrome PWA] --ws://localhost:7420--> (adb reverse over USB) --> [daemon @ 127.0.0.1:7420]
                                                                          ├─ ydotoold (uinput: keys/mouse)
                                                                          ├─ GNOME Shell extension (D-Bus: windows/context)
                                                                          └─ CLI tools (gio, wpctl, playerctl, wl-copy…)
```

- **Cable tunnel:** the daemon watches `adb track-devices`. When an authorized device appears, it runs `adb reverse tcp:7420 tcp:7420` automatically. On the phone, `localhost:7420` then reaches the PC over USB.
- **Nothing on the network:** the daemon binds to **127.0.0.1 only**. Nothing is reachable over Wi-Fi or the LAN.
- **Root of trust:** the USB-debugging RSA authorization (the "Allow this computer?" prompt on the phone).
- **Device pairing** (other local processes and browser tabs on the PC can also reach 127.0.0.1):
  1. On first connect, the phone asks to pair. The daemon shows a 6-digit code in a GNOME notification, and the user types it on the phone.
  2. The daemon issues a random 256-bit device token. The phone keeps it in IndexedDB, and the PC keeps only a hash of it in `~/.config/controllerdeck/devices.json`.
  3. Every WebSocket connection starts with `auth{token}`. Tokens can be revoked from the PC builder.
- **Protection against malicious web pages:** the daemon rejects any request whose `Host` header is not `localhost:7420` or `127.0.0.1:7420` (this blocks DNS rebinding). It also checks the `Origin` header on the WebSocket upgrade and on HTTP calls that change something.
- **Catalog-only execution:**
  - The phone sends `{connector, params}` (or a tile id). It never sends a command string.
  - The daemon validates params against the connector's zod schema.
  - Processes are spawned with **argv arrays and `shell: false`** (execa).
  - "Run script" may only run executable files in `~/.config/controllerdeck/scripts/`, selected by name. You create those scripts on the PC yourself.
- Secure context: Chrome treats `http://localhost` as secure, so Wake Lock, Vibration, the service worker and PWA install all work.

## 2. Protocol (JSON over one WebSocket, versioned)

Shared zod schemas live in `packages/protocol`, so the phone and the daemon use the same TypeScript types.

| Direction | Message | Purpose |
|---|---|---|
| C→S | `hello{v, token}` / `pair.request` / `pair.confirm{code}` | Handshake and pairing |
| C→S | `invoke{reqId, tileId}` or `invoke{reqId, connector, params}` | Run an action |
| S→C | `result{reqId, ok, error?}` | Feedback (vibration and flash on success or error) |
| C→S | `input.pointer{dx,dy,buttons}` / `input.scroll` / `input.text` | Trackpad and keyboard add-ons (high rate; coalesced to one per animation frame) |
| C→S | `slider.set{tileId, value}` | Sliders and dials |
| S→C | `slider.error{tileId, error}` | A slider set failed or was refused |
| S→C | `state.patch{key, value}` | Live status tiles (subscribe by key) |
| S→C | `context{app, wmClass, title}` | Active-window change, which drives auto page switch |
| C↔S | `config.get` / `config.put{rev}` / `config.updated{rev}` | Builder edits, with optimistic revision check; changes sync between phone and PC |
| S→C | `catalog{connectors[], tileTypes[]}` | Connector list plus a JSON Schema for each, used to generate builder forms |

## 3. Daemon (TypeScript/Node 22)

**Stack:** Fastify, `@fastify/websocket`, `@fastify/static` (serves the PWA build), zod with `zod-to-json-schema`, `execa`, `dbus-next`, `pino`. It runs as a **systemd user service**.

**Connector interface** (`apps/daemon/src/connectors/*`):
```ts
defineConnector({ id: 'web.search', title: 'Google search', category: 'Web',
  params: z.object({ query: z.string().optional(), engine: z.enum([...]) }),
  run: async (p, ctx) => ctx.open(`https://www.google.com/search?q=${encodeURIComponent(p.query ?? await ctx.promptOnPhone())}`) })
```

**v1 connector catalog (GNOME Wayland backends):**

| Category | Connectors | Backend |
|---|---|---|
| Keys | Key combo (e.g. Alt+Left = Back, Alt+Right = Forward), type text | `ydotool` via `ydotoold` (a udev rule gives the user access to `/dev/uinput`) |
| Apps | Launch app (picked from the list of `.desktop` files), open folder | `gtk-launch`, `gio open` |
| Terminal | New terminal (optional working dir), run Claude Code in project X | `ptyxis --new-window -d DIR -- claude` (`ptyxis` is Fedora's default terminal) |
| Web | Open URL, Google/GitHub/docs search, with a query typed on the phone | `gio open` |
| Windows | Focus/cycle app, move to workspace, maximize, close | GNOME extension D-Bus |
| Media | Play/pause, next, previous, volume slider, mute | `playerctl` / MPRIS, `wpctl` |
| System | Lock, screenshot, brightness slider, notification | `loginctl`, GNOME D-Bus, `brightnessctl` |
| Clipboard | Paste snippet, copy text to the phone | `wl-copy` / `wl-paste` |
| Dev | Run a named script, open a repo in VS Code, git status tile | scripts dir, `code`, `git` |
| Flow | **Sequence** (steps with delays), switch page/profile | internal |

Connector ids as built (lowercase kebab after the dot; `ConnectorId` allows no capitals): `keys.combo`, `keys.type`, `apps.launch`, `files.open-folder`, `terminal.new`, `claude.open`, `dev.open-in-vscode`, `web.open`, `web.search`, `window.focus-app`, `window.cycle-app`, `window.action`, `window.move-to-workspace`, `window.switch-workspace`, `media.control`, `audio.volume`, `audio.mic-mute`, `system.lock`, `system.screenshot`, `system.brightness`, `system.notify`, `clipboard.paste`, `clipboard.to-phone`, `scripts.run`, `flow.sequence`.

**Status providers** (they emit `state.patch`): clock, CPU/RAM (from `/proc`), now playing (MPRIS), git branch/dirty state for a configured repo, active window, and **Claude Code status**. For Claude Code, the installer adds Claude Code hooks (`Notification` and `Stop`) that send a POST to `127.0.0.1:7420/hooks/claude` (token-protected). The tile then shows "Claude needs input" or "Claude done" and vibrates the phone.

**GNOME Shell extension** (`gnome-extension/`, written in GJS): it exposes the `org.controllerdeck.Shell` D-Bus interface with the `ActiveWindowChanged` signal and the methods `ListWindows`, `FocusApp`, `MoveToWorkspace` and `WindowAction`. This is needed because Wayland blocks window control from outside GNOME Shell.

**Config:** `~/.config/controllerdeck/config.json` (with a revision number; written atomically; the previous 20 versions are kept for undo):
```
profiles[] → pages[] → { grid:{cols,rows}, tiles[] }
tile = { id, type, pos:{x,y,w,h}, label, icon, color, props, action?:{connector, params} }
contextRules[] = { match:{wmClass|titleRegex}, pageId }
```

## 4. Phone/PC UI (one PWA: React + Vite + TS)

- **Deck mode (phone):**
  - Full-screen grid, swipe between pages, folder tiles open sub-grids.
  - A press calls `navigator.vibrate(15)` immediately, then gives a stronger pattern on error.
  - Screen Wake Lock is toggled in settings and re-acquired when the page becomes visible.
  - The manifest uses `display: fullscreen` and locks orientation.
  - A connection indicator shows when the cable is unplugged, and the app reconnects automatically.
- **Tile types are add-ons** (`apps/deck/src/tiles/*`). Each one registers `{type, render, editor, defaultSize}`:
  - Button
  - Status
  - Slider/Dial
  - Folder
  - Trackpad (multi-tile size)
  - Keyboard/text input
  - Page switch

  The user enables add-ons and places them on the grid at any size.
- **Builder / edit mode** (on the phone via long-press, or at `localhost:7420` in the PC browser with a responsive layout):
  - Grid editor: drag, resize and add tiles (`dnd-kit`), set columns × rows per page.
  - Tile inspector: label, icon (Lucide set plus emoji), color, and tile type.
  - **Action picker:** browse the catalog by category, pick a connector, and fill a **form generated automatically from its JSON Schema** (enum → select, string → input, app picker, script picker). There is no free text that gets executed.
  - Sequence editor (list of steps), context rules ("when VS Code is focused, show page Dev"), profiles, paired devices and revoke, import/export of config.
- **Starter profile included:** Browser Back/Forward, New Terminal, Claude Code (current project), Google Search, VS Code, Play/Pause, a volume slider, a Claude status tile, Lock, Screenshot.

## 5. Repo layout (pnpm workspaces)
```
packages/protocol/      zod schemas + types (messages, config, catalog)
apps/daemon/            Fastify server, auth, adb watcher, connectors/, status/, dbus/
apps/deck/              React PWA (deck + builder), tiles/ add-ons
gnome-extension/        controllerdeck@local (GJS)
scripts/install.sh      udev rule, ydotoold + daemon systemd user units, extension install, Claude hooks
```

## 6. Milestones
1. **Skeleton:** protocol package, daemon serving the PWA, adb auto-reverse, pairing and token auth, one connector (`web.open`), a button tile with vibration and wake lock.
2. **Core connectors:** keys (ydotool), apps, terminal and Claude Code, web search, media, volume. Sequence connector.
3. **Builder:** grid editor, schema-driven action forms, config sync, starter profile.
4. **GNOME extension:** window connectors, context auto-switching.
5. **Add-ons:** status tiles (including the Claude Code hooks), sliders, trackpad, keyboard, folders.

## Verification
- Unit tests (vitest): zod validation rejects unknown connectors and bad params. The Host and Origin checks reject spoofed headers. Spawn calls always pass argv with `shell: false`.
- Security checks:
  - `curl` from the LAN IP fails (loopback bind).
  - `curl` with `Host: evil.com` gets a 403.
  - A WebSocket connection without a token is closed.
  - A path-traversal attempt in the script name is rejected.
- End to end:
  1. Plug in the phone. `adb reverse --list` shows 7420.
  2. Open `localhost:7420` in phone Chrome, pair with the code, install the PWA.
  3. Press tiles: the terminal opens, Claude Code launches in the repo, search opens, Alt+Left navigates back in the browser.
  4. Focus VS Code: the deck switches page.
  5. Edit a tile on the PC builder: the phone updates live.
  6. Unplug the cable: the phone shows disconnected, then reconnects when plugged back in.
