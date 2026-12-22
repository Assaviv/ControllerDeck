import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PipeProcess } from '../../exec.js';
import {
  BUTTON_CODES,
  EVENT_SIZE,
  buttonEvents,
  encodeEvents,
  moveEvents,
  wheelEvents,
} from './events.js';
import { HELPER_SCRIPT, YdotooldSink } from './ydotoold.js';

// Nothing here goes near the real ydotoold: every socket path is in a temp dir.

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cd-input-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('encodeEvents (struct input_event, 64-bit little-endian)', () => {
  it('packs 24 bytes per event: zero timeval, u16 type, u16 code, s32 value', () => {
    const buf = encodeEvents(moveEvents(-5, 300));
    expect(buf.length).toBe(3 * EVENT_SIZE);
    expect(buf.toString('hex')).toBe(
      [
        '00'.repeat(16) + '0200' + '0000' + 'fbffffff', // EV_REL REL_X -5
        '00'.repeat(16) + '0200' + '0100' + '2c010000', // EV_REL REL_Y 300
        '00'.repeat(16) + '0000' + '0000' + '00000000', // EV_SYN SYN_REPORT 0
      ].join(''),
    );
  });

  it('buttons are EV_KEY BTN_* 1/0; wheel down is a negative REL_WHEEL', () => {
    const [down] = buttonEvents('right', true);
    expect(down).toEqual({ type: 1, code: BUTTON_CODES.right, value: 1 });
    expect(encodeEvents([down!]).subarray(16).toString('hex')).toBe('0100' + '1101' + '01000000');
    expect(wheelEvents(1, 2)).toEqual([
      { type: 2, code: 6, value: 1 },
      { type: 2, code: 8, value: -2 },
      { type: 0, code: 0, value: 0 },
    ]);
    expect(moveEvents(0, 0)).toEqual([]);
  });
});

/** A fake helper process that records what the sink writes to its stdin. */
function fakePipe() {
  const procs: { args: readonly string[]; data: Buffer[]; exit: (code?: string) => void }[] = [];
  const pipe = vi.fn((_file: string, args: readonly string[]): PipeProcess => {
    let exit!: (r: { code?: string }) => void;
    const exited = new Promise<{ code?: string }>((r) => (exit = r));
    let alive = true;
    const rec = {
      args,
      data: [] as Buffer[],
      exit: (code?: string) => ((alive = false), exit({ code })),
    };
    procs.push(rec);
    return {
      write: (d) => alive && (rec.data.push(Buffer.from(d)), true),
      end: () => {},
      exited,
      kill: () => rec.exit(),
    };
  });
  return { pipe, procs };
}

const until = async (cond: () => boolean) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(cond()).toBe(true);
};

describe('YdotooldSink', () => {
  it('reports and drops events while the socket is missing, retrying later', async () => {
    const { pipe } = fakePipe();
    const onError = vi.fn();
    let t = 0;
    const sink = new YdotooldSink({
      log: { warn: vi.fn() },
      onError,
      pipe,
      socketPath: () => join(dir, 'missing.sock'),
      now: () => t,
    });
    sink.write(moveEvents(1, 1));
    await until(() => onError.mock.calls.length === 1);
    expect(onError).toHaveBeenCalledWith('ydotoold not running');
    sink.write(moveEvents(1, 1)); // within the retry delay: dropped, no new check
    t = 5000;
    sink.write(moveEvents(1, 1));
    await until(() => onError.mock.calls.length === 2);
    expect(pipe).not.toHaveBeenCalled();
    sink.close();
  });

  it('starts one helper with the socket as argv, and a new one after it exits', async () => {
    const path = join(dir, 'idle.sock');
    // Any unix socket passes the check; the fake pipe never connects to it.
    const server: Server = createServer((s) => s.destroy());
    await new Promise<void>((r) => server.listen(path, r));
    const { pipe, procs } = fakePipe();
    let t = 0;
    const sink = new YdotooldSink({
      log: { warn: vi.fn() },
      pipe,
      socketPath: () => path,
      now: () => t,
    });
    sink.write(moveEvents(1, 0));
    sink.write(moveEvents(2, 0)); // while starting: kept and sent once it is up
    await until(() => procs.length === 1 && procs[0]!.data.length === 2);
    expect(pipe).toHaveBeenCalledWith('python3', ['-I', '-c', HELPER_SCRIPT, path]);
    sink.write(moveEvents(3, 0));
    expect(procs[0]!.data).toHaveLength(3);
    expect(Buffer.concat(procs[0]!.data)).toEqual(
      encodeEvents([...moveEvents(1, 0), ...moveEvents(2, 0), ...moveEvents(3, 0)]),
    );
    procs[0]!.exit(); // ydotoold restarted, say
    await new Promise((r) => setTimeout(r, 0));
    t = 5000;
    sink.write(moveEvents(4, 0));
    await until(() => procs.length === 2 && procs[1]!.data.length === 1);
    sink.close();
    await new Promise<void>((r) => server.close(() => r()));
  });
});

const hasPython = spawnSync('python3', ['-c', 'pass']).status === 0;

// End to end with the real helper: a Python receiver binds a SOCK_DGRAM socket in the temp
// dir (Node can't) and prints each datagram it gets as hex. This is the shape ydotoold
// expects: one 24-byte input_event per datagram.
describe.runIf(hasPython)('helper → fake ydotoold socket', () => {
  it('delivers each event as its own 24-byte datagram, in order', async () => {
    const path = join(dir, 'fake-ydotoold.sock');
    const receiver = spawn('python3', [
      '-I',
      '-c',
      [
        'import socket, sys',
        's = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)',
        's.bind(sys.argv[1])',
        's.settimeout(5)',
        'print("ready", flush=True)',
        'for _ in range(int(sys.argv[2])):',
        '    print(s.recv(64).hex(), flush=True)',
      ].join('\n'),
      path,
      '5',
    ]);
    let out = '';
    receiver.stdout.on('data', (d: Buffer) => (out += d.toString()));
    await until(() => out.startsWith('ready'));

    const sink = new YdotooldSink({ log: { warn: vi.fn() }, socketPath: () => path });
    const events = [...moveEvents(7, -2), ...buttonEvents('left', true)];
    sink.write(events.slice(0, 3));
    sink.write(events.slice(3));
    await until(() => out.trim().split('\n').length === 6);
    sink.close();
    receiver.kill();
    const datagrams = out.trim().split('\n').slice(1);
    expect(datagrams).toEqual(events.map((e) => encodeEvents([e]).toString('hex')));
  });
});
