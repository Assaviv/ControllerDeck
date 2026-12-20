# 03 – adb auto-reverse

## Goal
When the phone is plugged in and authorized, `localhost:7420` on the phone reaches the daemon without any manual step.

## Implementation
1. `apps/daemon/src/adb/watcher.ts`: spawn `adb track-devices -l` with execa and `shell: false`, and parse its length-prefixed device list.
2. For every serial in state `device`, run `adb -s <serial> reverse tcp:7420 tcp:7420`. Run it again on reconnect. Ignore `unauthorized` / `offline`, but log them ("accept the USB debugging prompt on the phone").
3. If `adb` exits (for example the server restarts), restart it with backoff (1s → 30s).
4. Expose `adbState` (a list of devices and whether the reverse is active) for a later status endpoint and for the builder's devices screen (03/07).
5. On shutdown, run `adb reverse --remove tcp:7420` for each device.

## Scope Limits
- Uses the system `adb` (`/usr/bin/adb`). Nothing is bundled.
- There is no Wi-Fi adb (`adb connect`) path.

## Dependencies
- `execa`.

## Check When Done
- [ ] Plug in the phone, and `adb reverse --list` shows `tcp:7420 tcp:7420` within 2s.
- [ ] Unplug and replug the phone: the reverse comes back. `adb kill-server`: the watcher recovers.
- [x] Unit test for the track-devices parser against sample output.
