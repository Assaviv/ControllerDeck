# 01 – Feasibility check on the real phone

## Goal
Answer the questions the documentation leaves open, on the user's phone and PC, before building anything on them. The result is a filled-in table here and a decision: go ahead, or fall back to BLE.

## Implementation
1. **PC side:** a throwaway Python script (kept out of the repo) that registers an RFCOMM service with BlueZ and echoes every line back. It uses `python3-dbus` and `python3-gobject`; both are installed on the target PC.
   - `org.bluez.ProfileManager1.RegisterProfile(path, uuid, options)` with `Role: "server"` and `RequireAuthentication: true` ([BlueZ docs](https://bluez.readthedocs.io/en/latest/profile-api/)).
   - It runs as the normal user, without sudo.
2. **Phone side:** a small test page, opened from the existing `localhost:7420` origin through Chrome DevTools. It calls `navigator.serial.requestPort()` with `allowedBluetoothServiceClassIds: [uuid]` and `filters: [{ bluetoothServiceClassId: uuid }]` ([Chrome docs](https://developer.chrome.com/blog/serial-over-bluetooth)), then opens the port and measures. `requestPort()` needs a real tap by the user.
3. Pair the phone and the PC in their system Bluetooth settings (the user does this).
4. Fill in:

| # | Question | Why it matters | Result |
|---|---|---|---|
| 1 | Can a normal user register the service? | No sudo at run time | |
| 2 | Does Chrome's list show the PC, and only the PC? | Setup flow | |
| 3 | If they were paired **before** the service existed, does it still show up, or must they pair again? | Android remembers a device's services from pairing | |
| 4 | Does `getPorts()` still return the PC after the app is closed and reopened, and after the phone restarts? | Reconnecting without a tap | |
| 5 | Can the port be opened without a tap once granted? | Automatic reconnect | |
| 6 | Does the PC ask to allow each connection? | Unattended reconnect | |
| 7 | How does each side learn the link dropped (out of range, Bluetooth off, PC suspended), and how fast? | Heartbeat timing | |
| 8 | Round trip for a 100-byte message: median and 95th percentile, both idle and at 60 messages/s | Buttons and trackpad feel | |
| 9 | Time to send 30 KB and 200 KB | Loading the layout | |
| 10 | Does music from the phone to Bluetooth headphones stutter while connected? | Everyday use | |
| 11 | Does the app open from its icon with the cable out? | The whole idea | |

## Decision
- **Go ahead** if 1, 2 and 11 work, and the median round trip is under 100 ms.
- **4 or 5 fails:** still go ahead, but the user taps **Connect** once each time the app is opened (03 has that button anyway).
- **1 or 2 fails:** stop and redesign on BLE.
- **8 is slow only at 60 messages/s:** go ahead; lower the trackpad's send rate on Bluetooth.

## Scope Limits
- Nothing from this step ships.
- The phone's settings are changed only by the user.

## Check When Done
- [ ] Every row of the table has a measured result.
- [ ] The decision is written at the top of this file, and 02–04 are corrected where the results differ from what they assume.
- [ ] The test service is stopped, and nothing is left registered on the PC.
