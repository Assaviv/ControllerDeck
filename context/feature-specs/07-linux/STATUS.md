# 07 – Other Linux distributions and desktops — status

ControllerDeck runs on Fedora with GNOME today. This feature makes it run on other distributions, on KDE Plasma, and on Sway and Hyprland. Fedora with GNOME keeps working exactly as it does now.

| # | Sub-feature | Layer | Depends on | Status | PR |
|---|---|---|---|---|---|
| 01 | [Platform layer](01-platform-layer.md) | Daemon + Protocol + Deck | – | 🟨 Built on `feat/platform-layer`, check on the PC and phone pending | |
| 02 | [Installer and other GNOME distributions](02-installer-and-distros.md) | Install + Daemon + Extension | 01 | 🟨 Built on `feat/installer-distros`, tested in containers. Check on the PC and on real installations pending | |
| 03 | [KDE Plasma](03-kde-plasma.md) | Daemon + Protocol + Deck + Install | 01, 02 | 🟨 Built on `feat/kde-plasma`, tested in containers with Plasma 6.8 and 6.3. Check on a real installation pending | |
| 04 | [Sway and Hyprland](04-sway-hyprland.md) | Daemon + Protocol + Deck + Install | 01, 02 | 🟨 Built on `feat/sway-hyprland`. Sway 1.12 tested in a container; Hyprland only with fake sockets. Check on real installations pending | |

01 comes first; [08 Windows](../08-windows/STATUS.md) needs it too. 03 and 04 can run in parallel.

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## What works where
What each target should reach when this feature is done.

| | GNOME | KDE Plasma | Sway / Hyprland | Other desktops |
|---|---|---|---|---|
| Cable, pairing, builder, links, scripts, sequences | ✅ | ✅ | ✅ | ✅ |
| Keys, typing, trackpad | ✅ | ✅ | ✅ | ✅ |
| Volume (PipeWire), media, CPU, memory, git | ✅ | ✅ | ✅ | ✅ |
| Window actions, switching pages by app | ✅ | ✅ (03), containers only | ✅ except minimize and maximize (Hyprland untested) | – |
| Screenshot tool that reports the result | ✅ | Built (03), taking a picture not tested | ✅ with `grim` and `slurp` | If the portal supports it |
| Lock | ✅ | ✅ (03), containers only | ✅ with `swaylock`, or `hyprlock` on Hyprland | If the desktop listens to `loginctl` |
| Pairing without a notification service | – (it has one) | ✅ in the daemon's terminal | ✅ in the daemon's terminal | ✅ in the daemon's terminal |
| Bluetooth (BlueZ) | ✅ | ✅ | ✅ | ✅ |

"Other desktops" (Cinnamon, XFCE, MATE…) get everything that needs no window control. Tiles that can't work say why.

## Key decisions
- **One layer, chosen at startup.** Connectors ask the platform for "volume" or "windows", not for `wpctl` or the GNOME extension.
- **A missing part disables its tiles, never the daemon.** The deck shows the reason, for example "GNOME extension not active".
- **A layout stays valid on every PC.** An action the PC can't do is kept in the layout and shown as unavailable. Rejecting it would make the daemon set the whole layout aside at startup.
- **systemd is required.** Apps are started with `systemd-run`, and the daemon and ydotoold run as user services.
- **systemd 250 or newer.** `ExitType=cgroup`, which VS Code needs, was added in 250. Older versions use a scope instead (02), tested with 249.
- **ydotool 1.x is required.** 0.1.8 has other arguments. Checked on 2026-12-22 and, in containers, on 2026-12-23 (Fedora 44, Ubuntu 24.04 and 26.04, Debian 13, Arch):

| Distribution | ydotool in the repository |
|---|---|
| Fedora 44 | 1.0.4 |
| Ubuntu 26.04 (resolute) and later | 1.0.4 |
| Ubuntu 24.04 to 25.10 | 0.1.8, too old |
| Debian testing | 1.0.4 |
| Debian 13 | 1.0.4, from backports only |
| Debian 12 and older | 0.1.8, too old |
| Arch | 1.0.4 |

- **No new way in.** Loopback only, catalog only, argv only and `shell: false` stay as they are on every target. `/dev/uinput` access uses the `uaccess` rule, never the `input` group.

## Out of scope, planned for
- Distributions without systemd (Alpine, Void, Artix).
- Window control on X11 and on Cinnamon, XFCE or MATE.
- PulseAudio without PipeWire.
- Flatpak, Snap, deb or rpm packages: installing stays "clone, build, run the script".
- Immutable distributions (Silverblue, Bazzite, NixOS). They need their own way to install ydotool and the udev rule.

## Testing
Each target needs a real installation or a virtual machine with a desktop; the phone can be a browser on the same machine. Someone goes through the checklist in each spec. Tests with fakes are not enough to call a target supported.

## Branches
One branch and PR per sub-feature into `main`.
