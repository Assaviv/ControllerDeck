import { stat } from 'node:fs/promises';
import type { FastifyBaseLogger } from 'fastify';
import { pipe as defaultPipe, type PipeProcess, type Piper } from '../exec.js';
import { ydotoolSocket } from '../connectors/keys/ydotool.js';
import { EVENT_SIZE, encodeEvents, type InputEvent } from './events.js';

/** Where the input service writes its events. */
export interface InputSink {
  write(events: readonly InputEvent[]): void;
  close(): void;
}

/**
 * Node has no unix datagram sockets (`dgram` is UDP only), and ydotoold only reads
 * datagrams. So one long-lived Python helper (python3 ships with Fedora) owns the socket:
 * it reads 24-byte records from stdin and sends each as its own datagram. Moving the cursor
 * then costs a pipe write instead of a `ydotool` process per event (~5 ms median to spawn
 * even `true` here; the helper starts once, ~25 ms). The script is fixed and gets the socket
 * path as argv (no shell). It exits when the socket goes away (ydotoold restarted), and the
 * sink starts a new one on the next event.
 */
export const HELPER_SCRIPT = [
  'import os, socket, sys',
  's = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)',
  's.connect(sys.argv[1])',
  'buf = b""',
  'while True:',
  '    data = os.read(0, 4096)',
  '    if not data:',
  '        break',
  '    buf += data',
  `    n = len(buf) // ${EVENT_SIZE} * ${EVENT_SIZE}`,
  `    for i in range(0, n, ${EVENT_SIZE}):`,
  `        s.send(buf[i:i + ${EVENT_SIZE}])`,
  '    buf = buf[n:]',
].join('\n');

export interface YdotooldSinkOptions {
  log: Pick<FastifyBaseLogger, 'warn'>;
  /** Called when events had to be dropped (no socket, no python3, helper died). */
  onError?: (reason: string) => void;
  /** Defaults to `ydotoolSocket()` (`$YDOTOOL_SOCKET` or `$XDG_RUNTIME_DIR/.ydotool_socket`). */
  socketPath?: () => string;
  /** Override for tests. */
  pipe?: Piper;
  /** After the helper fails, wait this long before starting another (ms). */
  retryMs?: number;
  now?: () => number;
}

export class YdotooldSink implements InputSink {
  private proc: PipeProcess | null = null;
  /** Events written while the helper is starting (the socket check is async). */
  private pending: Buffer[] = [];
  private starting = false;
  private failedAt = -Infinity;
  private closed = false;
  private readonly pipe: Piper;
  private readonly now: () => number;

  constructor(private readonly opts: YdotooldSinkOptions) {
    this.pipe = opts.pipe ?? defaultPipe;
    this.now = opts.now ?? Date.now;
  }

  write(events: readonly InputEvent[]): void {
    if (this.closed || events.length === 0) return;
    const bytes = encodeEvents(events);
    if (this.proc?.write(bytes)) return;
    if (this.now() - this.failedAt < (this.opts.retryMs ?? 2000)) return; // dropped
    // Keep only a little while starting: a stale burst is worse than a lost frame.
    this.pending.push(bytes);
    if (this.pending.length > 8) this.pending.shift();
    if (!this.starting) void this.start();
  }

  close(): void {
    this.closed = true;
    this.pending = [];
    this.proc?.kill();
    this.proc = null;
  }

  private async start(): Promise<void> {
    this.starting = true;
    const path = (this.opts.socketPath ?? ydotoolSocket)();
    let ok = false;
    try {
      ok = (await stat(path)).isSocket();
    } catch {
      // missing
    }
    this.starting = false;
    if (this.closed) return;
    if (!ok) return this.fail('ydotoold not running');
    const proc = this.pipe('python3', ['-I', '-c', HELPER_SCRIPT, path]);
    this.proc = proc;
    void proc.exited.then((r) => {
      if (this.proc !== proc) return;
      this.proc = null;
      if (!this.closed)
        this.fail(
          r.code === 'ENOENT' ? 'python3 not installed' : 'lost the connection to ydotoold',
        );
    });
    for (const b of this.pending.splice(0)) proc.write(b);
  }

  private fail(reason: string): void {
    this.pending = [];
    this.failedAt = this.now();
    this.opts.log.warn({ reason }, 'input: cannot reach ydotoold; dropping pointer events');
    this.opts.onError?.(reason);
  }
}
