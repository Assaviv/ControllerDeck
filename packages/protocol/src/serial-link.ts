// The Bluetooth link (06): the WebSocket's text messages over a plain byte stream (RFCOMM).
// Shared by both ends, so they can't disagree. No timers, sockets or text codecs in here:
// the owner passes them in, and calls `tick()` about once a second.
//
// Everything travels in small frames: kind (1 byte), payload length (2 bytes, big-endian),
// payload. A message is split over PART frames and one END frame. One large write locks the
// link up (06/01), so a sender keeps at most WINDOW bytes unconfirmed, and the receiver
// confirms what it has read. The other kinds slip in between the frames of a large message.

/** The RFCOMM service, so Chrome's list shows only a PC that runs ControllerDeck. */
export const BLUETOOTH_SERVICE_UUID = 'dc660719-a411-4778-9fad-1f9263ceddd3';

const PART = 0;
const END = 1;
/** Payload: how many bytes were read since the last one (4 bytes, big-endian). */
const ACK = 2;
const PING = 3;
const PONG = 4;
/** Payload: `<code> <reason>`; the other side hangs up after it. */
const CLOSE = 5;

const HEADER = 3;
const MAX_PAYLOAD = 900;
/** Bytes that may be on their way unconfirmed. 10 KB in one go worked in 06/01, 30 KB did not. */
const WINDOW = 8 * 1024;
/** Confirm after this many bytes. Well below WINDOW, so the sender rarely has to wait. */
const ACK_EVERY = 2 * 1024;
/** Confirm sooner once a message is complete, so `inFlight` shows how far behind small ones are. */
const ACK_AT_END = 256;
/** Silence before asking whether the other side is still there, and before giving up on it. */
const PING_AFTER_MS = 5_000;
const DEAD_AFTER_MS = 12_000;

/** Close codes of the link itself; other codes are the WebSocket ones the daemon already uses. */
export const LINK_LOST = 1006;
const LINK_BAD_DATA = 1002;
const LINK_TOO_BIG = 1009;

export interface SerialLinkOptions {
  /** Puts bytes on the wire, in order. */
  write(bytes: Uint8Array): void;
  onMessage(text: string): void;
  /**
   * Called once. The owner closes the port then, after what was written has gone out (a CLOSE
   * frame may be the last thing written). Nothing is sent or received afterwards.
   */
  onClose(code: number, reason: string): void;
  encode(text: string): Uint8Array;
  decode(bytes: Uint8Array): string;
  /** Milliseconds from any monotonic clock. */
  now(): number;
}

export class SerialLink {
  /** Longest message accepted, in bytes. The daemon keeps this small until `hello`. */
  maxMessage = 1024 * 1024;
  closed = false;

  /** Messages not completely sent yet; `offset` is how far the first one got. */
  private queue: Uint8Array[] = [];
  private offset = 0;
  private queuedBytes = 0;
  private unconfirmed = 0;

  private input: Uint8Array = new Uint8Array(0);
  private parts: Uint8Array[] = [];
  private partBytes = 0;
  private toConfirm = 0;

  private lastHeard: number;
  private pinged = false;

  constructor(private readonly o: SerialLinkOptions) {
    this.lastHeard = o.now();
  }

  /** Bytes waiting for the other side to keep up. Above 0, new messages arrive late. */
  get backlog(): number {
    return this.queuedBytes - this.offset;
  }

  /**
   * Bytes sent and not confirmed yet; up to about 300 is normal on an idle link. A stream where
   * only the latest value matters (trackpad, slider) should merge instead of sending above ~600.
   */
  get inFlight(): number {
    return this.unconfirmed;
  }

  send(text: string): void {
    if (this.closed) return;
    const bytes = this.o.encode(text);
    this.queue.push(bytes);
    this.queuedBytes += bytes.length;
    this.pump();
  }

  /** Bytes from the wire, cut anywhere. */
  receive(bytes: Uint8Array): void {
    if (this.closed) return;
    this.lastHeard = this.o.now();
    this.pinged = false;
    this.input = this.input.length ? concat([this.input, bytes]) : bytes;
    this.toConfirm += bytes.length;
    let at = 0;
    let ended = false;
    while (!this.closed && this.input.length - at >= HEADER) {
      const length = (this.input[at + 1]! << 8) | this.input[at + 2]!;
      if (length > MAX_PAYLOAD) return this.close(LINK_BAD_DATA, 'bad frame');
      const end = at + HEADER + length;
      if (this.input.length < end) break;
      if (this.input[at] === END) ended = true;
      this.frame(this.input[at]!, this.input.slice(at + HEADER, end));
      at = end;
    }
    if (this.closed) return;
    this.input = this.input.slice(at);
    if (this.toConfirm >= (ended ? ACK_AT_END : ACK_EVERY)) {
      const n = this.toConfirm;
      this.toConfirm = 0;
      this.write(ACK, new Uint8Array([n >>> 24, n >>> 16, n >>> 8, n]));
    }
  }

  /** Call about once a second. */
  tick(): void {
    if (this.closed) return;
    const silent = this.o.now() - this.lastHeard;
    if (silent >= DEAD_AFTER_MS) this.finish(LINK_LOST, 'no answer');
    else if (silent >= PING_AFTER_MS && !this.pinged) {
      this.pinged = true;
      this.write(PING);
    }
  }

  /** Tells the other side why, then ends the link. */
  close(code: number, reason: string): void {
    if (this.closed) return;
    this.write(CLOSE, this.o.encode(`${code} ${reason.slice(0, 100)}`));
    this.finish(code, reason);
  }

  /** The port itself failed or ended: nothing more can be sent. */
  lost(reason: string): void {
    this.finish(LINK_LOST, reason);
  }

  private finish(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.queue = [];
    this.parts = [];
    this.o.onClose(code, reason);
  }

  private frame(kind: number, payload: Uint8Array): void {
    switch (kind) {
      case PART:
      case END: {
        this.partBytes += payload.length;
        if (this.partBytes > this.maxMessage) return this.close(LINK_TOO_BIG, 'message too big');
        this.parts.push(payload);
        if (kind === PART) return;
        const message = concat(this.parts);
        this.parts = [];
        this.partBytes = 0;
        return this.o.onMessage(this.o.decode(message));
      }
      case ACK: {
        if (payload.length !== 4) return this.close(LINK_BAD_DATA, 'bad frame');
        const n = payload.reduce((sum, b) => sum * 256 + b, 0);
        this.unconfirmed = Math.max(0, this.unconfirmed - n);
        return this.pump();
      }
      case PING:
        return this.write(PONG);
      case PONG:
        return;
      case CLOSE: {
        const [, code, reason] = /^(\d{4}) ([^]*)$/.exec(this.o.decode(payload)) ?? [];
        return this.finish(code ? Number(code) : LINK_LOST, reason ?? '');
      }
      default:
        return this.close(LINK_BAD_DATA, 'bad frame');
    }
  }

  /** Sends as much of the queue as the window allows. */
  private pump(): void {
    while (!this.closed && this.queue.length > 0) {
      if (this.unconfirmed + HEADER + MAX_PAYLOAD > WINDOW) return;
      const message = this.queue[0]!;
      const payload = message.subarray(this.offset, this.offset + MAX_PAYLOAD);
      const last = this.offset + payload.length >= message.length;
      if (last) {
        this.queue.shift();
        this.queuedBytes -= message.length;
        this.offset = 0;
      } else this.offset += payload.length;
      this.write(last ? END : PART, payload);
    }
  }

  /** Every byte counts towards the window, but only messages wait for it. */
  private write(kind: number, payload: Uint8Array = new Uint8Array(0)): void {
    const frame = new Uint8Array(HEADER + payload.length);
    frame.set([kind, payload.length >> 8, payload.length & 0xff]);
    frame.set(payload, HEADER);
    this.unconfirmed += frame.length;
    this.o.write(frame);
  }
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
