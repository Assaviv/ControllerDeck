import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeHelper } from '../test/bluetooth.js';
import { testPlatform } from '../test/platform.js';
import { BluetoothService } from './service.js';
import { BluetoothSocket } from './socket.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup() {
  const helper = fakeHelper();
  const sockets: BluetoothSocket[] = [];
  const log = { info: vi.fn(), warn: vi.fn() };
  const pairing = { open: false };
  const service = new BluetoothService({
    connect: (s) => void sockets.push(s),
    isPairing: () => pairing.open,
    log,
    bluetooth: () => testPlatform({ pipe: helper.pipe }).bluetooth,
  });
  service.setEnabled(true);
  return { helper, sockets, log, pairing, service };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('BluetoothService', () => {
  it('closes a link that says no hello within 10 s, but waits while a code is open', async () => {
    const { helper, pairing } = setup();
    const quiet = helper.connect();
    let code: number | undefined;
    void quiet.closed.then((c) => (code = c));
    await pass(9_500);
    expect(code).toBeUndefined();
    await pass(1_000);
    expect(code).toBe(4401);

    const slow = helper.connect();
    code = undefined;
    void slow.closed.then((c) => (code = c));
    pairing.open = true;
    await pass(60_000);
    expect(code).toBeUndefined();
    pairing.open = false;
    await pass(11_000);
    expect(code).toBe(4401);
  });

  it('gives up on a phone that went out of range', async () => {
    const { helper, sockets, service } = setup();
    helper.state('waiting');
    const phone = helper.connect();
    sockets[0]!.authenticated();
    const closed = vi.fn();
    sockets[0]!.on('close', closed);
    await pass(30_000);
    expect(closed).not.toHaveBeenCalled(); // idle, but it answers the pings
    expect(service.state).toBe('connected');
    phone.silent = true;
    await pass(19_000);
    expect(closed).toHaveBeenCalledOnce();
    expect(service.state).toBe('waiting');
  });

  it('ignores bytes of a link that is not the current one', () => {
    const { helper, sockets } = setup();
    const old = helper.connect();
    old.drop();
    helper.connect();
    const got = vi.fn();
    sockets[1]!.on('message', got);
    sockets[1]!.on('close', got);
    helper.frame('D', 1, Buffer.from([1, 0, 2, 0x7b, 0x7d]));
    helper.frame('D', 1, Buffer.from([99]));
    helper.frame('C', 1);
    expect(got).not.toHaveBeenCalled();
    helper.frame('D', 2, Buffer.from([1, 0, 2, 0x7b, 0x7d]));
    expect(got).toHaveBeenCalledExactlyOnceWith('{}', false);
  });

  it('restarts the helper after 1, 2, 4 … 30 s, and logs the failure once', async () => {
    const { helper, sockets, log, service } = setup();
    helper.state('waiting');
    helper.connect();
    const closed = vi.fn();
    sockets[0]!.on('close', closed);
    for (const wait of [1, 2, 4, 8, 16, 30, 30]) {
      const n = helper.starts.length;
      helper.starts.at(-1)!.exit();
      await pass(wait * 1000 - 1);
      expect(helper.starts).toHaveLength(n);
      await pass(1);
      expect(helper.starts).toHaveLength(n + 1);
    }
    expect(closed).toHaveBeenCalledOnce();
    expect(service.state).toBe('failed');
    expect(log.warn).toHaveBeenCalledOnce();

    helper.state('waiting');
    await pass(60_000); // it ran well for a while: quick again
    const n = helper.starts.length;
    helper.starts.at(-1)!.exit();
    await pass(1000);
    expect(helper.starts).toHaveLength(n + 1);
  });

  it('missing packages: reported, and looked for again every 30 s', async () => {
    const { helper, log, service } = setup();
    for (let i = 1; i <= 3; i++) {
      helper.state('missing-packages');
      helper.starts.at(-1)!.exit();
      await pass(29_000);
      expect(helper.starts).toHaveLength(i);
      await pass(1_000);
      expect(service.state).toBe('missing-packages');
    }
    expect(log.warn).toHaveBeenCalledOnce();
    helper.starts.at(-1)!.exit({ code: 'ENOENT' });
    await pass(0);
    expect(service.state).toBe('missing-packages');
  });

  it('off while waiting to restart: no new helper', async () => {
    const { helper, service } = setup();
    helper.starts[0]!.exit();
    await pass(0);
    service.setEnabled(false);
    await pass(60_000);
    expect(helper.starts).toHaveLength(1);
    expect(service.state).toBeUndefined();
  });
});

describe('BluetoothSocket on a slow link', () => {
  it('keeps only the newest value per status key, and everything else', () => {
    vi.useRealTimers();
    const wire: Uint8Array[] = [];
    const socket = new BluetoothSocket({ write: (b) => void wire.push(b), hangUp: () => {} });
    const patch = (key: string, value: number) =>
      socket.send(JSON.stringify({ type: 'state.patch', key, value }));
    patch('volume', 0); // not slow yet: goes out
    socket.send(JSON.stringify({ type: 'config', config: 'x'.repeat(100_000) }));
    for (let i = 1; i <= 50; i++) {
      patch('volume', i);
      patch('sys.cpu', -i);
      socket.send(JSON.stringify({ type: 'result', reqId: `r${i}` }));
    }
    // Confirm everything written until nothing is left (ACK frame: kind 2, 4 bytes).
    const got: Record<string, unknown>[] = [];
    let message = '';
    while (wire.length > 0) {
      const frames = wire.splice(0);
      for (const f of frames) {
        if (f[0]! > 1) continue;
        message += Buffer.from(f.subarray(3)).toString();
        if (f[0] === 1) {
          got.push(JSON.parse(message) as Record<string, unknown>);
          message = '';
        }
      }
      const ack = Buffer.from([2, 0, 4, 0, 0, 0, 0]);
      ack.writeUInt32BE(
        frames.reduce((n, f) => n + f.length, 0),
        3,
      );
      socket.receive(ack);
    }
    expect(got.filter((m) => m.type === 'result').map((m) => m.reqId)).toEqual(
      Array.from({ length: 50 }, (_, i) => `r${i + 1}`),
    );
    expect(got.filter((m) => m.type === 'config')).toHaveLength(1);
    expect(got.filter((m) => m.type === 'state.patch').map((m) => [m.key, m.value])).toEqual([
      ['volume', 0],
      ['volume', 50],
      ['sys.cpu', -50],
    ]);
  });
});
