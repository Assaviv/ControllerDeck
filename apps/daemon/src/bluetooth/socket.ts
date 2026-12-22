import { EventEmitter } from 'node:events';
import { SerialLink } from '@controllerdeck/protocol';
import type { DeckSocket } from '../ws/socket.js';

/** Longest message before `hello`; afterwards it is 1 MiB, like the WebSocket. */
const MAX_BEFORE_HELLO = 4 * 1024;
const MAX_MESSAGE = 1024 * 1024;
/** With more than this waiting, only the newest value of each status key is kept. */
const SLOW_BACKLOG = 64 * 1024;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface BluetoothSocketOptions {
  write: (bytes: Uint8Array) => void;
  /** Called once: drop the connection, after what was written has gone out. */
  hangUp: () => void;
}

/** A phone connected over Bluetooth, looking like the cable's WebSocket. */
export class BluetoothSocket extends EventEmitter implements DeckSocket {
  readonly OPEN = 1;
  readyState = 1;
  isAuthenticated = false;
  private readonly link: SerialLink;
  /** Status values held back while the link is slow. Not empty only above SLOW_BACKLOG. */
  private readonly held = new Map<string, string>();

  constructor(opts: BluetoothSocketOptions) {
    super();
    this.link = new SerialLink({
      write: opts.write,
      onMessage: (text) => this.emit('message', text, false),
      onClose: (code, reason) => {
        this.readyState = 3;
        this.held.clear();
        opts.hangUp();
        this.emit('close', code, reason);
      },
      encode: (text) => encoder.encode(text),
      decode: (bytes) => decoder.decode(bytes),
      now: () => performance.now(),
    });
    this.link.maxMessage = MAX_BEFORE_HELLO;
  }

  authenticated(): void {
    this.isAuthenticated = true;
    this.link.maxMessage = MAX_MESSAGE;
  }

  send(text: string): void {
    if (this.link.backlog > SLOW_BACKLOG && text.startsWith('{"type":"state.patch"')) {
      this.held.set((JSON.parse(text) as { key: string }).key, text);
    } else this.link.send(text);
  }

  close(code = 1000, reason = ''): void {
    this.link.close(code, reason);
  }

  /** Bytes from the phone. */
  receive(bytes: Uint8Array): void {
    this.link.receive(bytes);
    for (const [key, text] of this.held) {
      if (this.link.backlog > SLOW_BACKLOG) break;
      this.held.delete(key);
      this.link.send(text);
    }
  }

  /** The connection is gone: nothing more can be sent. */
  lost(reason: string): void {
    this.link.lost(reason);
  }

  tick(): void {
    this.link.tick();
  }
}
