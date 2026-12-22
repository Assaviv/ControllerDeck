# 08 – Bluetooth

## Goal
The phone can connect to a Windows PC by Bluetooth too, with the same switch, automatic choice and setup guide as on Linux ([06](../06-bluetooth/STATUS.md)).

## Implementation
1. **Service in the helper:** `RfcommServiceProvider` with our UUID and a `StreamSocketListener`, protected so that only paired devices can connect, with encryption. It does what the Python helper does on Linux: accepts a connection and copies bytes. It doesn't look inside them.
2. **Same frames as today's helper:** state, opened, data, closed, each with a link number. `bluetooth/service.ts`, `SerialLink` and the phone's side stay unchanged. The newest connection wins.
3. **States** for the status panel: off, no adapter, Bluetooth turned off, waiting, connected. "Missing packages" doesn't exist here.
4. **Adapter turned off or removed:** wait for it to come back, without errors in a loop.
5. **Pairing:** done by the user in Windows' settings and started from the phone, which is what worked on Linux.
6. **Setup guide** (`ui/BluetoothSetup.tsx`): the steps name GNOME today. Take the PC's system from `health.platform` and show the text for Windows. Include the phone's sound: a paired PC may offer itself as a speaker, as happened on Linux, so tell the user to turn off Audio and Calls for it on the phone if it does.
7. **Phone with two PCs:** Chrome's list can hold both. The guide shows the name of the PC it's for, and "Choose PC" says which one is in use.

## Scope Limits
- No Bluetooth LE.
- The daemon doesn't pair, remove devices, or turn the adapter on or off.

## Dependencies
- Row 12 in [01](01-feasibility.md) passed. If it needs package identity, [07](07-installer.md) has to provide that first, including signing.
- A PC with Bluetooth; a virtual machine isn't enough.

## Check When Done
- [ ] The daemon's Bluetooth tests also pass with frames recorded from the Windows helper.
- [ ] The 06 checklists in `TESTING.md` pass with a Windows PC.
- [ ] A phone that isn't paired can't connect. A paired phone without a token gets nothing.
- [ ] Pulling the cable: Bluetooth takes over within 5 s, and gives way when the cable is back.
- [ ] 200 KB each way arrives complete, also both ways at once.
- [ ] Sleep and wake of the PC: the phone reconnects by itself.
- [ ] With the switch off, the service isn't visible to other devices.
