# 04 – Connection settings and setup guide

## Goal
Anyone can set up Bluetooth once by following the screen, always see which connection is in use, and choose between them.

## Implementation
1. **Settings → Connection** on the phone:
   - **Automatic / Cable / Bluetooth**, saved per phone.
   - The connection in use: "Connected by cable" or "Connected by Bluetooth".
   - **Set up Bluetooth** until a PC is granted; afterwards the PC's row with **Choose again**.
2. **Setup guide**, started while connected by cable. Each step checks itself where it can:
   1. Turn on "Allow Bluetooth connections" (`settings.bluetooth` from [02](02-daemon-link.md)). The daemon reports whether the adapter is ready.
   2. Pair the phone and the PC in the system Bluetooth settings. The guide says where, on both. Pairing must come after step 1, or the phone doesn't know about the service. If the two were already paired, remove the PC on the phone and pair again.
      - Start the pairing on the phone only. In the 06/02–03 trial, a second request from the PC made the phone drop the pairing at once, while the PC still showed it as paired. Chrome's list was then empty.
      - Turn off **Audio** and **Calls** for the PC in the phone's Bluetooth settings (gear next to its name). Otherwise the PC acts as a Bluetooth speaker, and all of the phone's sound comes out of it.
   3. **Restart Chrome:** Settings → Apps → Chrome → Force stop, then open the deck again. Until then Chrome's list says "No compatible devices found". The guide continues here after the restart.
   4. **Choose PC** opens Chrome's device list.
   5. Test: connect over Bluetooth and get an answer. Then "You can unplug the cable".
3. **Connection badge:** a cable or Bluetooth icon next to the state. When disconnected, the text fits the setting:
   - Cable: "Plug in the cable" (as today).
   - Bluetooth: "Bluetooth not connected", with a **Connect** button to try again at once.
   - Automatic: "Plug in the cable, or connect by Bluetooth" with the same button.
4. **PC builder:** the PC status panel shows the Bluetooth state from `health` and the on/off switch. The devices list shows how each phone is connected.
5. **Docs:** a Bluetooth section in `README.md`, and a checklist plus troubleshooting rows in `TESTING.md`.

## Scope Limits
- The app can't pair devices or turn Bluetooth on for the user. It can only say how.
- Setup starts over the cable. The app has to be installed and paired that way first.

## Notes (as built)
- **Files** in `apps/deck/src/`: `ui/BluetoothSetup.tsx` (guide), `ui/ConnectionSection.tsx` (Settings → Connection), `device/bluetoothSetup.ts` (how far the guide got), `ui/bluetoothState.ts` (the PC's states in words), and the Bluetooth part of `ui/manage/ManageSheet.tsx`.
- **Six steps instead of five:** Audio and Calls got a step of their own, between pairing and restarting Chrome.
- **Progress** is in the phone's local storage (`controllerdeck.bluetoothSetup`). If the app starts while the guide waits for the restart, it moves on to choosing the PC. A mere reload does the same; Chrome's list is then empty, and that step offers the way back. Closed with ✕, the guide continues from Settings.
- **A PC Chrome already knows** skips the "Choose PC" step, also when Chrome reports it a moment later.
- **The test** puts the socket on Bluetooth only, with the cable in, and passes on `hello.ok` over Bluetooth. This was chosen over "unplug the cable now": it needs no action, it can tell failure from a user who hasn't unplugged yet, and the deck is still usable after a failure. The saved setting is never changed, so nothing has to be repaired if the app is killed. It gives up after 25 s.
- **Starting the guide sets the phone to Automatic**, because setup needs the cable and "Bluetooth" ignores it.
- **Tapping "Bluetooth" without a chosen PC** opens the guide instead of cutting the phone off.
- **Set to Cable**, Settings doesn't show the PC's row, because Chrome isn't asked then. It is asked when "Bluetooth" is tapped.
- **The PC's row has no name:** Chrome doesn't tell the app what the PC is called.
- **The badge** names the connection ("Connected by cable") and shows the icon only once a PC was chosen or the setting was changed. The status cell in the grid shows the icon and the text; the **Connect** button is in the badge in Settings, because the cell is itself a button.
- **`DeviceEntry.bluetooth`** is `true` or absent, because an older deck refuses unknown fields. A browser on the PC looks like a phone on the cable to the daemon, so the list shows no connection for a device called "PC browser". A PC browser paired under another name is shown as "By cable" on other devices.
- **Turning Bluetooth off over Bluetooth:** the disconnect counts as the answer, so the app keeps "off" instead of rolling back. A phone set to Bluetooth only goes to Automatic. It warns first, also when another phone is on Bluetooth.
- **Right after switching on**, the daemon says `waiting` until its helper has looked at the adapter (about a second). The screens ask again after 1.5–2 s, so they don't show "ready" too early.

## Check When Done
- [ ] Starting from a phone that has never been paired with the PC, following only the screen ends with a working Bluetooth connection.
- [ ] Closing and reopening the app without the cable reconnects by itself, also after a phone restart.
- [ ] Music on Bluetooth headphones doesn't stutter while the deck is connected.
- [ ] The badge and Settings always name the connection really in use.
- [ ] Bluetooth off on the phone, off on the PC, and out of range each show a message that says what to do.
- [ ] Turning "Allow Bluetooth connections" off on the PC disconnects a Bluetooth phone, and the cable still works.
- [ ] A user who never sets up Bluetooth sees no change apart from the new Connection row.
