# 01 – Feasibility check on the real phone

**Decision (2026-12-22): go ahead with Bluetooth serial.** Checks 1, 2 and 11 work and the median round trip is well under 100 ms. Three findings change the design: transfers must be sent in confirmed pieces, the service needs a fixed channel, and Chrome must be restarted after pairing.

Measured on a Samsung phone (Android 13, Chrome 159) and a PC with an Intel 8087:0a2a adapter (BlueZ 5.88), next to each other. Both were on 2.4 GHz Wi-Fi, which shares the band with Bluetooth and may explain the slow outliers; that was not confirmed.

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
| 1 | Can a normal user register the service? | No sudo at run time | **Yes.** `RegisterProfile` works as uid 1000. A custom UUID needs an explicit `Channel`: without one the service is listed but nothing listens, and connecting fails. |
| 2 | Does Chrome's list show the PC, and only the PC? | Setup flow | **Yes**, only the PC, after Chrome was restarted. Chrome reads the paired devices' services when its Bluetooth code starts, or at the moment of pairing, before Android has fetched them, and doesn't look again. Pairing while Chrome is running therefore gives an empty list until Chrome is force-stopped. |
| 3 | If they were paired **before** the service existed, does it still show up, or must they pair again? | Android remembers a device's services from pairing | **Not by itself.** A service added after pairing was not in the phone's list 12 s later. Turning the service on before pairing works. Whether anything short of pairing again refreshes it was not tested. |
| 4 | Does `getPorts()` still return the PC after the app is closed and reopened, and after the phone restarts? | Reconnecting without a tap | **Yes after a force stop.** A phone restart was not tested. `getPorts()` returns one entry per service of the PC (3 here), including ones we never asked for, so pick ours by UUID. |
| 5 | Can the port be opened without a tap once granted? | Automatic reconnect | **Yes**, with no tap since the page loaded, about 1 s (0.1–2 s). |
| 6 | Does the PC ask to allow each connection? | Unattended reconnect | **No prompt.** The PC was marked as trusting the phone after normal pairing. |
| 7 | How does each side learn the link dropped (out of range, Bluetooth off, PC suspended), and how fast? | Heartbeat timing | PC service killed: the phone's read fails within 2 s with `UnknownError`. Phone app killed: the PC gets `ECONNRESET`. A link the phone had given up on looked open on the PC until the phone reconnected. Out of range, Bluetooth off and suspend were not tested; the heartbeat covers them. |
| 8 | Round trip for a 100-byte message: median and 95th percentile, both idle and at 60 messages/s | Buttons and trackpad feel | 100 bytes, one at a time: median 42–58 ms, p95 256–716 ms, worst about 1.1 s. Sent by the PC unasked, also after 3 s of silence: 60–125 ms. At 60/s: one run median 18 ms and p95 215 ms (50-byte messages, short answers), an earlier one with 99 bytes echoed back fell behind to a median of 1.8 s. |
| 9 | Time to send 30 KB and 200 KB | Loading the layout | In one write, 30 KB **gets stuck** from PC to phone; 10 KB works (0.5 s). In pieces that are each confirmed: 30 KB in 0.2–0.4 s down and 0.4–0.9 s up; 200 KB in 8.5 s down and 2.9 s up. |
| 10 | Does music from the phone to Bluetooth headphones stutter while connected? | Everyday use | Not tested. |
| 11 | Does the app open from its icon with the cable out? | The whole idea | **Yes.** After a force stop and with the cable out, the deck opens and shows "Plug in the cable". |

## Decision
- **Go ahead** if 1, 2 and 11 work, and the median round trip is under 100 ms.
- **4 or 5 fails:** still go ahead, but the user taps **Connect** once each time the app is opened (03 has that button anyway).
- **1 or 2 fails:** stop and redesign on BLE.
- **8 is slow only at 60 messages/s:** go ahead; lower the trackpad's send rate on Bluetooth.

## Scope Limits
- Nothing from this step ships.
- The phone's settings are changed only by the user.

## Check When Done
- [ ] Every row of the table has a measured result. (Open: 10, a phone restart in 4, and out of range / Bluetooth off / suspend in 7. They are checked with 03 and 04.)
- [x] The decision is written at the top of this file, and 02–04 are corrected where the results differ from what they assume.
- [x] The test service is stopped, and nothing is left registered on the PC.
