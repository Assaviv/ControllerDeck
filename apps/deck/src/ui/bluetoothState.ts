import type { BluetoothState } from '@controllerdeck/protocol';

/** The PC's side of Bluetooth in words, with what to do when it isn't ready. */
export const BLUETOOTH_STATE: Record<BluetoothState, { ok: boolean; text: string }> = {
  waiting: { ok: true, text: 'ready, waiting for a phone' },
  connected: { ok: true, text: 'a phone is connected' },
  'no-adapter': { ok: false, text: 'this PC has none. A USB Bluetooth adapter adds it.' },
  'adapter-off': {
    ok: false,
    text: 'turned off on the PC. Turn it on in the PC’s Settings → Bluetooth.',
  },
  'missing-packages': {
    ok: false,
    text: 'two packages are missing. Run this on the PC: sudo dnf install python3-dbus python3-gobject',
  },
  failed: { ok: false, text: 'it stopped on the PC, and is being started again. Wait a moment.' },
};
