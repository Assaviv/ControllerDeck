# 01 – Feasibility check on a real PC

## Goal
Find out on a real Windows 11 PC whether the risky parts work, before building on them. The code is thrown away; the results go into this file.

## What to check

| # | Question | Pass when | If not |
|---|---|---|---|
| 1 | Does the phone work over the cable? `adb reverse tcp:7420 tcp:7420` with a small Node server on `127.0.0.1` | The page opens on the phone and a WebSocket stays open for 10 minutes | Look at the phone's USB driver first |
| 2 | Does Windows Firewall ask about a loopback-only server? | No question | Explain it in the installer |
| 3 | Can the C# helper be built on our Linux PC, WinRT parts included? | An `.exe` built on Fedora runs on Windows | Build it on Windows, or in a CI job |
| 4 | How large is the `.exe`, and how fast does it start? | Under 80 MB and 1 s | Require the .NET runtime instead of bundling it |
| 5 | How does Windows treat an unsigned helper? Defender, SmartScreen, Smart App Control | It runs after a clear, one-time step | Decide about signing, see [07](07-installer.md) |
| 6 | Round trip daemon → helper → `SendInput` | Under 10 ms, 125 mouse moves per second without a backlog | Look at the pipe before changing the design |
| 7 | Can the helper bring a window to the front while the user works elsewhere? | 9 of 10 tries, without side effects in the app that had focus | Accept the flashing taskbar button and say so on the phone |
| 8 | Now playing from Spotify and a browser, with `GlobalSystemMediaTransportControlsSessionManager` in an app without a package | Title, artist, state; play/pause and seek work | See "package identity" below |
| 9 | Does the [Snipping Tool](https://learn.microsoft.com/windows/apps/develop/launch/launch-snipping-tool) report its result to the helper? `LaunchUriForResultsAsync` with `ms-screenclip://capture/image` | 200 after a picture, 499 after Esc | Open the tool and stay silent on the phone |
| 10 | Do notifications from an unpackaged program show up, also with "Do not disturb" on? | The pairing code is visible | Show the code in the daemon's window |
| 11 | Can another app's window be moved to another virtual desktop in a supported way? | It moves | The action isn't offered on Windows |
| 12 | Bluetooth: `RfcommServiceProvider` in an unpackaged program, phone connects with Web Serial | The phone gets 200 KB each way | [08](08-bluetooth.md) needs package identity, or is dropped |

**Package identity.** Microsoft's pages list app capabilities for 8 (`globalMediaControl`) and 12 (`bluetooth`). Those are declared in a package. Whether a plain program is refused is what has to be found out. If it is, a "package with external location" gives a normal program an identity; note what that needs for signing.

## Scope Limits
- Nothing from here goes into the product.
- No installer, no changes to the PC besides developer tools. Remove them afterwards if wanted.

## Dependencies
- A Windows 11 PC, the phone and its cable. Node, adb and the .NET SDK on the PC.

## Check When Done
- [ ] Every row has a result, with the Windows version and the numbers measured.
- [ ] The specs 02–08 are updated with what was found.
- [ ] A clear answer: go on, go on without some parts, or stop.
