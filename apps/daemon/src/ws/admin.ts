import { stat } from 'node:fs/promises';
import type {
  AdbDeviceInfo,
  BluetoothState,
  DevicesRevoke,
  DeviceEntry,
  HistoryGet,
} from '@controllerdeck/protocol';
import type { AuthContext } from '../auth/session.js';
import { revokeDevice } from '../auth/session.js';
import type { ConfigStore } from '../config/store.js';
import { ydotoolSocket } from '../connectors/keys/ydotool.js';
import { BluetoothSocket } from '../bluetooth/socket.js';
import { send } from './send.js';
import type { DeckSocket } from '../ws/socket.js';

export interface AdminOptions {
  auth: AuthContext;
  config: Pick<ConfigStore, 'listHistory' | 'readHistory'>;
  /** The GNOME extension answers on D-Bus (ContextStore.available). */
  shellAvailable: () => boolean;
  /** What the adb watcher sees; undefined when the daemon isn't watching adb (tests). */
  adbDevices?: () => AdbDeviceInfo[] | undefined;
  /** Defaults to checking that the ydotoold socket exists. */
  ydotoold?: () => Promise<boolean>;
  /** The Bluetooth link's state (06/02); undefined while it is switched off. */
  bluetooth?: () => BluetoothState | undefined;
}

async function ydotooldSocketExists(): Promise<boolean> {
  try {
    return (await stat(ydotoolSocket())).isSocket();
  } catch {
    return false;
  }
}

/**
 * The management screens (03/07): paired devices (list, revoke), config history (list, read
 * one version — restoring is an ordinary `config.put`) and the PC's health. Replies go to the
 * socket that asked; only authenticated sockets get here.
 */
export function createAdmin(opts: AdminOptions) {
  const { auth } = opts;

  const devices = (deviceId: string | null): DeviceEntry[] =>
    auth.devices.list().map((d) => {
      const open = [...(auth.sockets.get(d.deviceId) ?? [])];
      return {
        ...d,
        connected: open.length > 0,
        current: d.deviceId === deviceId,
        bluetooth: open.some((s) => s instanceof BluetoothSocket) || undefined,
      };
    });

  return {
    devicesList(socket: DeckSocket, deviceId: string | null): void {
      send(socket, { type: 'devices', devices: devices(deviceId) });
    },

    /** Revoking this socket's own device closes it too (4401), so it gets no reply. */
    async devicesRevoke(msg: DevicesRevoke, socket: DeckSocket, deviceId: string | null) {
      const removed = await revokeDevice(auth, msg.deviceId);
      if (!removed) {
        send(socket, { type: 'error', code: 'unknown_device' });
        return;
      }
      auth.log.info({ deviceId: msg.deviceId, by: deviceId }, 'device revoked');
      send(socket, { type: 'devices', devices: devices(deviceId) });
    },

    async historyList(socket: DeckSocket): Promise<void> {
      send(socket, { type: 'history', entries: await opts.config.listHistory() });
    },

    async historyGet(msg: HistoryGet, socket: DeckSocket): Promise<void> {
      const r = await opts.config.readHistory(msg.rev);
      if (!r) send(socket, { type: 'error', code: 'history_not_found' });
      else if (!r.ok)
        send(socket, { type: 'error', code: 'history_invalid', message: r.error.slice(0, 200) });
      else send(socket, { type: 'history.version', rev: msg.rev, config: r.config });
    },

    async health(socket: DeckSocket): Promise<void> {
      send(socket, {
        type: 'health',
        adb: opts.adbDevices?.() ?? null,
        ydotoold: await (opts.ydotoold ?? ydotooldSocketExists)(),
        shellExtension: opts.shellAvailable(),
        bluetooth: opts.bluetooth?.(),
      });
    },
  };
}

export type Admin = ReturnType<typeof createAdmin>;
