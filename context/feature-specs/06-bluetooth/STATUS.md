# 06 – Bluetooth connection — status

A second way to connect the phone to the PC: **Bluetooth**, next to the USB cable. The cable keeps working exactly as it does today. The user can stay on automatic (cable when plugged in, Bluetooth otherwise) or pick one.

| # | Sub-feature | Layer | Depends on | Status | PR |
|---|---|---|---|---|---|
| 01 | [Feasibility check on the real phone](01-feasibility.md) | Throwaway | – | ✅ Done: go ahead, with three design changes | |
| 02 | [Bluetooth link on the PC](02-daemon-link.md) | Daemon + Protocol | 01 | 🟨 Built; works with the real phone. Rest of the checklist open | #17 |
| 03 | [Bluetooth transport on the phone](03-deck-transport.md) | Deck | 01 (testing needs 02) | 🟨 Built; switching both ways and reopening without the cable confirmed on the phone. Rest of the checklist open | #17 |
| 04 | [Connection settings and setup guide](04-settings-and-setup.md) | Deck + Daemon | 02, 03 | 🟨 Built (tests green); phone and PC check pending | [#19](https://github.com/Assaviv/ControllerDeck/pull/19) |

01 is done, and 02–04 include what it found. 02 and 03 can then run in parallel: they share only `SerialLink` in `packages/protocol`, which is written first and is on both branches.

Legend: ⬜ Not started · 🟨 In progress / in review · ✅ Done · ⏸ Deferred

## How it works
```
cable:      [deck PWA] --WebSocket--> localhost:7420 --adb reverse / USB--> [daemon]
Bluetooth:  [deck PWA] --Web Serial--> Bluetooth RFCOMM --> [BlueZ] --> [helper] --> [daemon]
```
Both carry the same JSON messages, handled by the same code on both ends. Only the pipe differs.

## Key decisions
- **Bluetooth Classic serial (RFCOMM)**, through the browser's Web Serial API. Chrome on Android supports Web Serial over Bluetooth RFCOMM [since version 138](https://developer.chrome.com/release-notes/138). Checked on the target phone (Android 13, Chrome 159): `navigator.serial` and `getPorts` exist at `http://localhost:7420`, which counts as a secure page.
- **The app opens without the cable.** The installed PWA is already cached by its service worker at `http://localhost:7420`, so it starts with no server behind that address. It is the same origin, so the pairing token and the settings are shared by both connections.
- **The first install and app updates still need the cable.** Bluetooth carries messages, not the app's files.
- **Reconnecting needs no tap.** Chrome remembers the PC after it is chosen once, also after a restart of Chrome.
- **Our own service UUID**, not the standard serial port one, so Chrome's device list can be filtered to this PC.
- **One connection at a time per phone.** Two live links would double the Claude sounds and vibrations.
- **Off by default on the PC.** Nobody gets a new way in without turning it on.

### Security
The USB connection's rules do not change: the daemon still listens on `127.0.0.1` only. Bluetooth adds one way in, with these layers:
1. **Bluetooth pairing.** The service requires a paired (authenticated, encrypted) device. An unpaired device nearby cannot connect.
2. **The device token.** `hello` with the token is required, as over the cable. Being paired with the PC is not enough: headphones, or another app on the phone, get nothing.
3. **Pairing codes** work the same, with the same attempt limits.
4. **Limits before `hello`:** 4 KiB per message and 10 s to authenticate, then the link is closed.

The Host/Origin checks protect against web pages reaching a local port. They don't apply to Bluetooth, because no web page on the PC can reach it.

### Alternatives considered
| Option | Why not |
|---|---|
| Web Bluetooth (BLE) | This phone's Chrome has no `bluetooth.getDevices()`, so the app would have to ask the user to pick the PC again after every restart. It is also slower, and messages must be split into small packets. It was the fallback, and is not needed. |
| Bluetooth tethering (network over Bluetooth) | The daemon would have to listen on a network address, and the app would need HTTPS with a certificate installed on the phone. It would also be a new origin: pair and set up again. It uses the phone's internet sharing. |
| adb over Bluetooth tethering | Needs `adb tcpip` over a cable again after every phone restart, and opens a debugging port on the phone's networks. |
| A native Android app | A second app to build and maintain; the project is a PWA. |

## Out of scope, planned for
- Wi-Fi, iOS and Bluetooth between other pairs of devices (e.g. deck in the PC browser).
- App updates over Bluetooth.
- More than one phone on Bluetooth at the same time.

## Branches
One branch and PR per sub-feature into `main`. 01 leaves no product code behind, only its results in this folder.
