import type { FastifyBaseLogger } from 'fastify';
import {
  BLUETOOTH_SERVICE_UUID,
  BluetoothState,
  type BluetoothState as State,
} from '@controllerdeck/protocol';
import { pipe as defaultPipe, type PipeProcess, type Piper } from '../exec.js';
import { CLOSE_UNAUTHORIZED } from '../ws/send.js';
import { HELPER_SCRIPT } from './helper.js';
import { BluetoothSocket } from './socket.js';

/** Fedora's own Python: python3-dbus and python3-gobject belong to it, not to one from mise. */
const PYTHON = '/usr/bin/python3';
/** Time to say a valid `hello`; it starts again when a pairing code is used or runs out. */
const HELLO_MS = 10_000;
const MIN_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;
/** The helper needs up to 1 s to hang up; after this it is killed. */
const EXIT_MS = 3_000;
const CLOSE_GOING_AWAY = 1001;

const FRAME_HEADER = 9;

/** One frame between the daemon and the helper (see helper.ts). */
export function helperFrame(kind: string, link: number, payload: Uint8Array = Buffer.alloc(0)) {
  const header = Buffer.alloc(FRAME_HEADER);
  header.write(kind, 0, 'latin1');
  header.writeUInt32BE(link, 1);
  header.writeUInt32BE(payload.length, 5);
  return Buffer.concat([header, payload]);
}

/** Splits a stream of helper frames, cut anywhere, back into frames. */
export function helperFrames(onFrame: (kind: string, link: number, payload: Buffer) => void) {
  let input: Buffer = Buffer.alloc(0);
  return (chunk: Buffer): void => {
    input = Buffer.concat([input, chunk]);
    while (input.length >= FRAME_HEADER) {
      const end = FRAME_HEADER + input.readUInt32BE(5);
      if (input.length < end) return;
      const frame = input.subarray(0, end);
      input = input.subarray(end);
      onFrame(frame.toString('latin1', 0, 1), frame.readUInt32BE(1), frame.subarray(FRAME_HEADER));
    }
  };
}

export interface BluetoothServiceOptions {
  /** A phone connected: the same handler the WebSocket goes to. */
  connect: (socket: BluetoothSocket) => void;
  /** This phone has a pairing code open, which has its own time limit. */
  isPairing: (socket: BluetoothSocket) => boolean;
  log: Pick<FastifyBaseLogger, 'info' | 'warn'>;
  /** Override for tests. */
  pipe?: Piper;
}

/**
 * The PC's end of the Bluetooth connection (06/02): keeps the helper running while it is
 * switched on, and turns the phone's connection into a `DeckSocket`.
 */
export class BluetoothService {
  private enabled = false;
  private helperState: State = 'waiting';
  private proc: PipeProcess | null = null;
  private current: { id: number; socket: BluetoothSocket } | null = null;
  private retry: NodeJS.Timeout | undefined;
  private retryMs = MIN_RETRY_MS;

  constructor(private readonly opts: BluetoothServiceOptions) {}

  /** Undefined while switched off. */
  get state(): State | undefined {
    if (!this.enabled) return undefined;
    return this.current?.socket.isAuthenticated ? 'connected' : this.helperState;
  }

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    if (!on) return void this.close();
    this.enabled = true;
    this.helperState = 'waiting';
    this.retryMs = MIN_RETRY_MS;
    this.start();
  }

  /** Tells the phone, unregisters the service, and resolves when the helper is gone. */
  async close(): Promise<void> {
    this.enabled = false;
    clearTimeout(this.retry);
    this.current?.socket.close(CLOSE_GOING_AWAY, 'bluetooth off');
    const proc = this.proc;
    this.proc = null;
    if (!proc) return;
    proc.end();
    const kill = setTimeout(() => proc.kill(), EXIT_MS);
    await proc.exited;
    clearTimeout(kill);
  }

  private start(): void {
    const startedAt = performance.now();
    let reason: string | undefined;
    const onOutput = helperFrames((kind, id, payload) => {
      if (this.proc !== proc) return;
      if (kind === 'S') this.setState(BluetoothState.parse(payload.toString()));
      else if (kind === 'E') reason = payload.toString().slice(0, 300);
      else if (kind === 'O') this.open(proc, id);
      else if (id !== this.current?.id) return;
      else if (kind === 'D') this.current.socket.receive(payload);
      else if (kind === 'C') this.current.socket.lost('disconnected');
    });
    const proc = (this.opts.pipe ?? defaultPipe)(
      PYTHON,
      ['-I', '-c', HELPER_SCRIPT, BLUETOOTH_SERVICE_UUID],
      onOutput,
    );
    this.proc = proc;
    void proc.exited.then(({ code }) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.current?.socket.lost('helper stopped');
      if (code === 'ENOENT') this.setState('missing-packages');
      else if (this.helperState !== 'missing-packages') this.setState('failed', reason);
      // Packages don't appear by themselves; a helper that ran for a while may come back fast.
      if (this.helperState === 'missing-packages') this.retryMs = MAX_RETRY_MS;
      else if (performance.now() - startedAt > MAX_RETRY_MS) this.retryMs = MIN_RETRY_MS;
      this.retry = setTimeout(() => this.start(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
    });
  }

  private open(proc: PipeProcess, id: number): void {
    this.current?.socket.lost('replaced');
    const socket = new BluetoothSocket({
      write: (bytes) => void proc.write(helperFrame('D', id, bytes)),
      hangUp: () => {
        clearInterval(timer);
        this.current = null;
        proc.write(helperFrame('C', id));
        this.opts.log.info({ link: id }, 'phone disconnected');
      },
    });
    let deadline = performance.now() + HELLO_MS;
    const timer = setInterval(() => {
      if (this.opts.isPairing(socket)) deadline = performance.now() + HELLO_MS;
      if (!socket.isAuthenticated && performance.now() >= deadline)
        socket.close(CLOSE_UNAUTHORIZED, 'no hello');
      else socket.tick();
    }, 1000);
    this.current = { id, socket };
    this.opts.log.info({ link: id }, 'phone connected');
    this.opts.connect(socket);
  }

  /** Logs changes only, so a helper that keeps failing doesn't fill the log. */
  private setState(state: State, reason?: string): void {
    if (state === this.helperState) return;
    this.helperState = state;
    if (state === 'waiting') this.opts.log.info({ state }, 'waiting for a phone');
    else this.opts.log.warn({ state, reason }, 'phones cannot connect over Bluetooth');
  }
}
