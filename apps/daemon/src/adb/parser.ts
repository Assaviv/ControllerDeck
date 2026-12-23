export interface AdbDevice {
  serial: string;
  /** `device`, `unauthorized`, `offline`, `authorizing`, `no permissions`, … */
  state: string;
  /** `-l` extras such as `model`, `product`, `transport_id`. */
  attrs: Record<string, string>;
}

/** This user may not open the phone: a udev rule is missing. */
export const NO_PERMISSIONS = 'no permissions';

/** Parses one device-list payload (`adb devices -l` format, one device per line). */
export function parseDeviceList(payload: string): AdbDevice[] {
  const devices: AdbDevice[] = [];
  for (const line of payload.split('\n')) {
    const [serial, first, ...rest] = line.trim().split(/\s+/);
    if (!serial || !first) continue;
    // The only state of two words. A reason with a link follows it, up to the attributes.
    const state = first === 'no' && rest[0]?.startsWith('permissions') ? NO_PERMISSIONS : first;
    const attrs: Record<string, string> = {};
    for (const kv of rest) {
      const i = kv.indexOf(':');
      if (i > 0) attrs[kv.slice(0, i)] = kv.slice(i + 1);
    }
    devices.push({ serial, state, attrs });
  }
  return devices;
}

/**
 * `adb track-devices` streams messages framed as a 4-hex-digit byte length followed by
 * that many bytes of device list. Each message is a full snapshot of attached devices.
 */
export class TrackDevicesParser {
  private buf = Buffer.alloc(0);

  /** Feeds raw stdout; returns every complete snapshot it contained (often zero or one). */
  push(chunk: Buffer | string): AdbDevice[][] {
    this.buf = Buffer.concat([this.buf, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
    const snapshots: AdbDevice[][] = [];
    while (this.buf.length >= 4) {
      const header = this.buf.subarray(0, 4).toString('ascii');
      if (!/^[0-9a-fA-F]{4}$/.test(header)) {
        this.buf = Buffer.alloc(0); // corrupt stream; drop and wait for the next restart
        throw new Error(`bad track-devices header: ${JSON.stringify(header)}`);
      }
      const len = parseInt(header, 16);
      if (this.buf.length < 4 + len) break;
      snapshots.push(parseDeviceList(this.buf.subarray(4, 4 + len).toString('utf8')));
      this.buf = this.buf.subarray(4 + len);
    }
    return snapshots;
  }
}
