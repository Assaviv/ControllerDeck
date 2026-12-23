import { z } from 'zod';
import { Config, LockerName, TerminalName } from './config.js';

// Management screens (03/07): paired devices, config history and the PC's health.
// Every reply goes only to the socket that asked.

const deviceId = z.string().min(1).max(64);
const rev = z.number().int().min(0);

// ---------- Client → Server ----------

export const DevicesList = z.strictObject({ type: z.literal('devices.list') });

/** Removes the device's token and closes its sockets. A device may revoke itself. */
export const DevicesRevoke = z.strictObject({ type: z.literal('devices.revoke'), deviceId });

export const HistoryList = z.strictObject({ type: z.literal('history.list') });

/** Asks for one saved version; restoring it is an ordinary `config.put` of that config. */
export const HistoryGet = z.strictObject({ type: z.literal('history.get'), rev });

export const HealthGet = z.strictObject({ type: z.literal('health.get') });

// ---------- Server → Client ----------

export const DeviceEntry = z.strictObject({
  deviceId,
  name: z.string().max(64),
  createdAt: z.string().max(64),
  lastSeen: z.string().max(64),
  /** Has at least one authenticated socket open now. */
  connected: z.boolean(),
  /** The device that asked. */
  current: z.boolean(),
  /** Connected over Bluetooth. Absent otherwise, because an older deck refuses new fields. */
  bluetooth: z.literal(true).optional(),
  /** May answer Claude's requests (09/05). Absent otherwise, for the same reason. */
  claudeAnswers: z.literal(true).optional(),
});

/** Reply to `devices.list`, and to `devices.revoke` (the list after the revoke). */
export const Devices = z.strictObject({
  type: z.literal('devices'),
  devices: z.array(DeviceEntry).max(256),
});

export const HistoryEntry = z.strictObject({
  /** The rev this version had; `history/<rev>.json`. */
  rev,
  /** When it was replaced (the file's mtime), ISO 8601. */
  savedAt: z.string().max(64),
});

/** Reply to `history.list`, newest first. */
export const History = z.strictObject({
  type: z.literal('history'),
  entries: z.array(HistoryEntry).max(1000),
});

/** Reply to `history.get`. */
export const HistoryVersion = z.strictObject({
  type: z.literal('history.version'),
  rev,
  config: Config,
});

export const AdbDeviceInfo = z.strictObject({
  serial: z.string().max(128),
  /** adb's state: `device`, `unauthorized`, `offline`, … */
  state: z.string().max(32),
  model: z.string().max(128).optional(),
  /** `adb reverse tcp:7420` is in place. */
  reverse: z.boolean(),
});

/**
 * The Bluetooth link on the PC (06/02), while `settings.bluetooth` is on. `waiting`: a phone can
 * connect. `failed`: the helper stopped and is being restarted (see the daemon's log).
 */
export const BluetoothState = z.enum([
  'no-adapter',
  'adapter-off',
  'missing-packages',
  'waiting',
  'connected',
  'failed',
]);

/** The PC's system, and what it can't do. */
export const PlatformInfo = z.strictObject({
  /** `linux`, … */
  id: z.string().max(32),
  /** `gnome`, … Absent when unknown. */
  desktop: z.string().max(64).optional(),
  /** Parts that are missing now, each with a short reason. */
  missing: z
    .array(z.strictObject({ part: z.string().max(32), reason: z.string().max(200) }))
    .max(32),
  /** Installed terminals `settings.terminal` can name, the default first. */
  terminals: z.array(TerminalName).max(32).optional(),
  /** Installed lockers `settings.locker` can name. Absent on a desktop that locks by itself. */
  lockers: z.array(LockerName).max(32).optional(),
  /** The package that lets this user open a phone over USB, when we know its name. */
  usbRules: z.string().max(64).optional(),
});

/** Reply to `health.get`: what the PC side needs, read from state the daemon already has. */
export const Health = z.strictObject({
  type: z.literal('health'),
  /** Phones adb sees; null when the daemon is not watching adb. */
  adb: z.array(AdbDeviceInfo).max(32).nullable(),
  /** The ydotoold socket exists (key combos, typing, paste). */
  ydotoold: z.boolean(),
  /** The GNOME extension answers on D-Bus. */
  shellExtension: z.boolean(),
  /** Absent = off, so a phone with an older deck (which refuses new fields) sees no change. */
  bluetooth: BluetoothState.optional(),
  /** Absent on a PC with an older daemon. */
  platform: PlatformInfo.optional(),
});

export type DevicesList = z.infer<typeof DevicesList>;
export type DevicesRevoke = z.infer<typeof DevicesRevoke>;
export type HistoryList = z.infer<typeof HistoryList>;
export type HistoryGet = z.infer<typeof HistoryGet>;
export type HealthGet = z.infer<typeof HealthGet>;
export type DeviceEntry = z.infer<typeof DeviceEntry>;
export type Devices = z.infer<typeof Devices>;
export type HistoryEntry = z.infer<typeof HistoryEntry>;
export type History = z.infer<typeof History>;
export type HistoryVersion = z.infer<typeof HistoryVersion>;
export type AdbDeviceInfo = z.infer<typeof AdbDeviceInfo>;
export type BluetoothState = z.infer<typeof BluetoothState>;
export type PlatformInfo = z.infer<typeof PlatformInfo>;
export type Health = z.infer<typeof Health>;
