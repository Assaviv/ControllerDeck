import { BLUETOOTH_SERVICE_UUID, SerialLink } from '@controllerdeck/protocol';
import type { Link, LinkEvents, Transport } from './transport';

// Bluetooth (06/03): Chrome's Web Serial API over RFCOMM, with the SerialLink both ends share.
// A port opens only if whoever had it before released both stream locks and closed it, so
// opening and releasing are done one after another (`busy`).

/** The part of Web Serial used here; TypeScript's DOM types don't have it. */
export interface BluetoothPort {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  getInfo(): { bluetoothServiceClassId?: number | string };
  open(options: { baudRate: number; bufferSize: number }): Promise<void>;
  close(): Promise<void>;
  forget(): Promise<void>;
}
export interface WebSerial {
  getPorts(): Promise<BluetoothPort[]>;
  requestPort(options: {
    allowedBluetoothServiceClassIds: string[];
    filters: { bluetoothServiceClassId: string }[];
  }): Promise<BluetoothPort>;
}
declare global {
  interface Navigator {
    readonly serial?: WebSerial;
  }
}

/** The baud rate means nothing over Bluetooth; the default buffer is only 255 bytes. */
const PORT_OPTIONS = { baudRate: 115200, bufferSize: 65536 };
/** Opening takes up to 2 s in range (06/01); a PC that is away can take much longer. */
const OPEN_TIMEOUT_MS = 10_000;
/** How long the last bytes (the CLOSE frame) may take to go out. */
const FLUSH_MS = 1000;
/** Above this many unconfirmed bytes, streams merge (see `SerialLink.inFlight`). */
const CONGESTED = 600;
/** Longest silence one tick can account for; see `keepAlive`. */
const MAX_TICK_MS = 2000;
/** SerialLink asks whether the other side is there after this much silence. */
const PING_AFTER_MS = 5000;

const noop = () => undefined;
const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/** `in`: asking doesn't touch the API itself. */
export const bluetoothSupported = () => 'serial' in navigator;

/** The ports of our service. Chrome lists every service of a chosen PC. */
async function ourPorts(): Promise<BluetoothPort[]> {
  const ports = (await navigator.serial?.getPorts()) ?? [];
  return ports.filter((p) => p.getInfo().bluetoothServiceClassId === BLUETOOTH_SERVICE_UUID);
}

/** Whether the user has chosen a PC before. */
export const bluetoothGranted = () =>
  ourPorts().then(
    (ports) => ports.length > 0,
    () => false,
  );

/** Chrome's device list; call it from a tap. False when it was closed without choosing. */
export async function choosePc(): Promise<boolean> {
  if (!navigator.serial) return false;
  let chosen: BluetoothPort;
  try {
    chosen = await navigator.serial.requestPort({
      allowedBluetoothServiceClassIds: [BLUETOOTH_SERVICE_UUID],
      filters: [{ bluetoothServiceClassId: BLUETOOTH_SERVICE_UUID }],
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') return false;
    throw err;
  }
  // One PC at a time: `open()` takes the first port, so an earlier choice must not stay.
  for (const p of await ourPorts()) if (p !== chosen) await p.forget().catch(noop);
  return true;
}

export function serialTransport(): Transport {
  /** Settles when no earlier link is still opening or releasing the port. Never rejects. */
  let busy: Promise<void> = Promise.resolve();

  const open = (events: LinkEvents): Link => {
    let link: SerialLink | null = null;
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      window.clearTimeout(timer);
      events.onClose();
    };
    // An `open()` that hangs can't be stopped: give up on it here, close it if it ever succeeds.
    const timer = window.setTimeout(end, OPEN_TIMEOUT_MS);

    const start = async () => {
      if (over) return;
      const port = (await ourPorts())[0];
      if (!port || over) return;
      await port.open(PORT_OPTIONS);
      if (over) return port.close();
      window.clearTimeout(timer);
      link = attach(port, events.onMessage, (released) => {
        busy = released;
        end();
      });
      events.onOpen();
    };
    busy = busy.then(start).catch((err: unknown) => {
      // Out of range or Bluetooth off is a DOMException; anything else is a bug.
      if (!(err instanceof DOMException)) console.error(err);
    });
    void busy.then(() => {
      if (!link) end();
    });

    return {
      get congested() {
        return link !== null && link.inFlight > CONGESTED;
      },
      send(text) {
        if (!link || link.closed) return false;
        link.send(text);
        return true;
      },
      close() {
        // Still opening: the PC has heard nothing from this link yet.
        if (!link) {
          end();
          return Promise.resolve();
        }
        link.close(1000, 'closed');
        return Promise.race([busy, wait(2 * FLUSH_MS)]);
      },
    };
  };
  return { open };
}

/** Runs a SerialLink on an open port. `onEnd` gets a promise that settles once it is released. */
function attach(
  port: BluetoothPort,
  onMessage: (text: string) => void,
  onEnd: (released: Promise<void>) => void,
): SerialLink {
  const reader = port.readable!.getReader();
  const writer = port.writable!.getWriter();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const alive = keepAlive(() => link.tick());
  const link: SerialLink = new SerialLink({
    // The stream writes one chunk at a time, in order.
    write: (bytes) => void writer.write(bytes).catch(() => link.lost('write failed')),
    onMessage: (text) => {
      try {
        onMessage(text);
      } catch (err) {
        // A bug in a listener must not stop the read loop halfway through a chunk.
        console.error(err);
      }
    },
    onClose: () => {
      alive.stop();
      onEnd(release());
    },
    encode: (text) => encoder.encode(text),
    decode: (bytes) => decoder.decode(bytes),
    now: () => alive.now(),
  });

  const read = async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        alive.heard();
        link.receive(value);
      }
    } catch {
      // The connection broke: this is how Chrome reports it.
    }
    link.lost('port ended');
    reader.releaseLock();
  };
  const reading = read();

  const release = async () => {
    // Closing the writer waits for what was written (our CLOSE frame).
    await Promise.race([writer.close(), wait(FLUSH_MS)]).catch(noop);
    writer.abort().catch(noop);
    writer.releaseLock();
    reader.cancel().catch(noop);
    await reading;
    await port.close().catch(noop);
  };
  return link;
}

/**
 * Ticks once a second, with a clock that doesn't count the time the phone kept the app asleep.
 * Timers of a hidden app run rarely or not at all, and then the silence says nothing about the
 * PC. Back in front, it asks at once whether the PC is still there.
 */
function keepAlive(tick: () => void) {
  let clock = 0;
  let heardAt = 0;
  let last = performance.now();
  const step = () => {
    const t = performance.now();
    clock += Math.min(t - last, MAX_TICK_MS);
    last = t;
    tick();
  };
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    clock = Math.max(clock, heardAt + PING_AFTER_MS);
    step();
  };
  const timer = window.setInterval(step, 1000);
  document.addEventListener('visibilitychange', onVisible);
  return {
    now: () => clock,
    heard: () => void (heardAt = clock),
    stop() {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    },
  };
}
