# 08 – Windows — status

ControllerDeck on a Windows 11 PC: the same phone app, layouts and pairing, with Windows doing the actions. Linux keeps working as it does now.

| # | Sub-feature | Layer | Depends on | Status | PR |
|---|---|---|---|---|---|
| 01 | [Feasibility check on a real PC](01-feasibility.md) | Throwaway | – | ⬜ Not started | |
| 02 | [Daemon on Windows](02-daemon-base.md) | Daemon | 01, 07/01 | ⬜ Not started | |
| 03 | [Windows helper](03-helper.md) | Helper (C#) + Daemon | 01, 07/01 | ⬜ Not started | |
| 04 | [Actions and status](04-actions-and-status.md) | Daemon + Helper | 02, 03 | ⬜ Not started | |
| 05 | [Keys, typing and trackpad](05-input.md) | Helper + Daemon | 03 | ⬜ Not started | |
| 06 | [Windows and page switching](06-windows-and-context.md) | Helper + Daemon | 03 | ⬜ Not started | |
| 07 | [Installer](07-installer.md) | Install | 04, 05, 06 | ⬜ Not started | |
| 08 | [Bluetooth](08-bluetooth.md) | Helper + Daemon + Deck | 07 | ⬜ Not started | |

All of it needs the [platform layer](../07-linux/01-platform-layer.md) (07/01) first, except 01. After 03, the three parts 04, 05 and 06 can run in parallel. 01–07 give a complete version over the cable; 08 is an addition.

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## How it works
```
[phone] --USB / adb reverse--> [daemon, Node, 127.0.0.1:7420] --stdin/stdout--> [controllerdeck-helper.exe]
                                                                                   ├─ keys, mouse, windows (Win32)
                                                                                   ├─ volume (Core Audio)
                                                                                   └─ media, screenshot, Bluetooth (WinRT)
```

## Key decisions
- **One small helper in C#**, started by the daemon and kept running. Node can't call these Windows functions itself. It is the same pattern as today's Python helpers for ydotoold and BlueZ: the daemon owns it, talks over stdin/stdout, and it exits with the daemon.
- **The daemon stays Node** and keeps all rules: pairing, the catalog, validation. The helper only does what the daemon asks, from a fixed list.
- **Runs as the user, never as administrator or as a Windows service.** A service has no access to the user's desktop.
- **Windows 11.** Windows 10 isn't blocked, but isn't tested.
- **Cable first, Bluetooth last.**

### Security
The rules don't change: loopback only, Host/Origin checks, device token, catalog only, argv only, `shell: false`. New on Windows:
- **`.cmd` and `.bat` files are never started with values from a tile.** Windows runs them through `cmd.exe`, where a crafted argument can run a second command. Node [refuses them without a shell](https://nodejs.org/en/blog/vulnerability/april-2024-security-releases-2) for that reason, and we don't work around it. Programs are started by their `.exe`.
- **File permissions:** modes such as `0600` have no effect. The token and device files live in the user's `%APPDATA%`, which other normal users can't read. 02 checks that.
- **The helper has no network access of its own** and accepts commands only from its parent's pipe.

### Known limits
| Limit | Reason |
|---|---|
| Keys and mouse don't reach apps running as administrator | [`SendInput`](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-sendinput) only works for programs at an equal or lower level, and Windows doesn't report the failure |
| No keys on the lock screen or in the administrator prompt | They are on a separate, protected desktop |
| Focusing a window may only make its taskbar button flash | [Windows decides](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-setforegroundwindow#remarks) who may bring a window to the front |
| Moving other apps' windows between virtual desktops | No supported way that we know of; 01 checks |

### Alternatives considered
| Option | Why not |
|---|---|
| PowerShell for everything | About as slow as starting a program on every press, and too slow for the trackpad. Fine for the installer |
| Calling Windows from Node (FFI) | Works for Win32. Media, Bluetooth and the screenshot result are WinRT, which is much harder that way; a crash would take the daemon down |
| AutoHotkey, nircmd and similar | More programs to install and trust, and they don't cover media or Bluetooth |
| Running the Linux version in WSL | WSL can't control Windows' keyboard, windows or sound |

## Out of scope, planned for
- Windows on ARM, Windows Server, several users at once.
- Microsoft Store.
- macOS.

## Testing
A real Windows 11 PC is needed for 01 and for every checklist. A virtual machine is enough for most of 02–07, but not for the phone's USB connection in every case, nor for Bluetooth. Unit tests with fakes run on Linux.

## Branches
One branch and PR per sub-feature into `main`. 01 leaves no product code behind, only its results in this folder.
