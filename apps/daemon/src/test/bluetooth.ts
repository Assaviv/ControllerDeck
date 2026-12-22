import { SerialLink } from '@controllerdeck/protocol';
import type { PipeProcess, Piper } from '../exec.js';
import { helperFrame, helperFrames } from '../bluetooth/service.js';
import type { TestClient } from './helpers.js';

export interface FakePhone extends Omit<TestClient, 'ws'> {
  link: SerialLink;
  /** The phone goes out of range: the PC hears nothing. */
  silent: boolean;
  /** The connection drops, and the helper notices. */
  drop(): void;
  close(): void;
}

/** A helper process in memory: phones "connect" to it, and nothing touches BlueZ. */
export function fakeHelper() {
  const starts: { args: readonly string[]; exit: (r?: { code?: string }) => void }[] = [];
  let out: (kind: string, link: number, payload?: Uint8Array) => void = () => {};
  const phones = new Map<number, { receive: (b: Buffer) => void; hungUp: () => void }>();
  let links = 0;

  const pipe: Piper = (_file, args, onOutput) => {
    let alive = true;
    let exit!: (r: { code?: string }) => void;
    const exited = new Promise<{ code?: string }>((r) => (exit = r));
    const stop = (r: { code?: string } = {}) => {
      alive = false;
      for (const p of phones.values()) p.hungUp();
      phones.clear();
      exit(r);
    };
    out = (kind, link, payload) => alive && onOutput!(helperFrame(kind, link, payload));
    const input = helperFrames((kind, link, payload) => {
      const phone = phones.get(link);
      if (kind === 'D') phone?.receive(payload);
      if (kind === 'C') {
        phones.delete(link);
        phone?.hungUp();
      }
    });
    starts.push({ args, exit: stop });
    const proc: PipeProcess = {
      // Later, like a real pipe: neither end runs inside the other's call.
      write: (data) => alive && (setImmediate(() => input(Buffer.from(data))), true),
      end: () => void setImmediate(() => stop()),
      exited,
      kill: () => stop(),
    };
    return proc;
  };

  const connect = (): FakePhone => {
    const id = ++links;
    const queue: Record<string, unknown>[] = [];
    const waiters: ((m: Record<string, unknown>) => void)[] = [];
    let closed!: (code: number) => void;
    const phone: FakePhone = {
      silent: false,
      link: new SerialLink({
        write: (b) => void setImmediate(() => phone.silent || out('D', id, b)),
        onMessage: (text) => {
          const m = JSON.parse(text) as Record<string, unknown>;
          const w = waiters.shift();
          if (w) w(m);
          else queue.push(m);
        },
        onClose: (code) => {
          closed(code);
          setImmediate(() => out('C', id));
        },
        encode: (t) => Buffer.from(t),
        decode: (b) => Buffer.from(b).toString(),
        now: () => performance.now(),
      }),
      closed: new Promise((r) => (closed = r)),
      send: (msg) => phone.link.send(typeof msg === 'string' ? msg : JSON.stringify(msg)),
      next: () =>
        new Promise((r) => {
          const m = queue.shift();
          if (m) r(m);
          else waiters.push(r);
        }),
      drop: () => {
        phones.delete(id);
        out('C', id);
      },
      close: () => phone.link.close(1000, ''),
    };
    phones.set(id, {
      receive: (b) => phone.silent || phone.link.receive(b),
      hungUp: () => phone.link.lost('port closed'),
    });
    out('O', id);
    return phone;
  };

  return {
    pipe,
    starts,
    connect,
    state: (s: string) => out('S', 0, Buffer.from(s)),
    /** Any frame, as the helper would send it. */
    frame: (kind: string, link: number, payload?: Uint8Array) => out(kind, link, payload),
  };
}
