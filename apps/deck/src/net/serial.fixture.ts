import { BLUETOOTH_SERVICE_UUID, SerialLink } from '@controllerdeck/protocol';
import type { BluetoothPort } from './serialTransport';

// Test helper: a fake `navigator.serial` whose PC runs a real SerialLink. Not used by the app.

/** A port with the PC behind it. As strict as Chrome: no second open, no close while locked. */
export class FakePort implements BluetoothPort {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  isOpen = false;
  opens = 0;
  forgotten = false;
  /** What `open()` waits for or fails with. */
  onOpen: () => Promise<void> = async () => {};
  /** Splits what the PC sends into pieces of this size. */
  cut = Infinity;
  /** The PC is out of range: nothing arrives on either side, and nobody is told. */
  silent = false;
  /** The PC's end of the current link, and what it got on all of them. */
  pc!: SerialLink;
  got: string[] = [];
  closes: number[] = [];
  /** Called for each message the PC gets. */
  onPcMessage: (text: string) => void = () => {};
  private input!: ReadableStreamDefaultController<Uint8Array>;

  constructor(private readonly uuid: string | number = BLUETOOTH_SERVICE_UUID) {}

  getInfo = () => ({ bluetoothServiceClassId: this.uuid });
  forget = async () => void (this.forgotten = true);

  async open() {
    if (this.isOpen) throw new DOMException('already open', 'InvalidStateError');
    this.opens++;
    await this.onOpen();
    this.isOpen = true;
    this.readable = new ReadableStream({ start: (c) => void (this.input = c) });
    const pc = new SerialLink({
      write: (b) => {
        for (let at = 0; !this.silent && at < b.length; at += this.cut)
          this.input.enqueue(b.slice(at, Math.min(b.length, at + this.cut)));
      },
      onMessage: (t) => {
        this.got.push(t);
        this.onPcMessage(t);
      },
      onClose: (code) => void this.closes.push(code),
      encode: (t) => new TextEncoder().encode(t),
      decode: (b) => new TextDecoder().decode(b),
      now: () => performance.now(),
    });
    this.pc = pc;
    this.writable = new WritableStream({
      write: (b) => {
        if (!this.silent) pc.receive(b);
      },
    });
  }

  async close() {
    if (!this.isOpen) throw new DOMException('not open', 'InvalidStateError');
    if (this.readable?.locked || this.writable?.locked) throw new TypeError('locked');
    this.isOpen = false;
  }

  /** The Bluetooth connection breaks: the phone's read fails. */
  drop() {
    this.input.error(new DOMException('lost', 'UnknownError'));
  }
}

/** Puts `ports` behind `navigator.serial`; `touched` counts every use of it. */
export function fakeSerial(ports: BluetoothPort[]) {
  const state = {
    ports,
    touched: 0,
    requestPort: async (_options: unknown): Promise<BluetoothPort> => {
      throw new DOMException('cancelled', 'NotFoundError');
    },
  };
  const serial = {
    getPorts: async () => state.ports,
    requestPort: (options: unknown) => state.requestPort(options),
  };
  Object.defineProperty(navigator, 'serial', {
    configurable: true,
    get: () => {
      state.touched++;
      return serial;
    },
  });
  return state;
}

export function removeSerial() {
  delete (navigator as { serial?: unknown }).serial;
}

export function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}
