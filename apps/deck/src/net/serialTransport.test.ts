// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BLUETOOTH_SERVICE_UUID } from '@controllerdeck/protocol';
import { FakePort, fakeSerial, removeSerial, setVisibility } from './serial.fixture';
import { bluetoothGranted, bluetoothSupported, choosePc, serialTransport } from './serialTransport';

const OTHER_SERVICE = '00001101-0000-1000-8000-00805f9b34fb';
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  setVisibility('visible');
  removeSerial();
  vi.useRealTimers();
});

/** A transport and a way to open links on it that records what happens. */
function rig(port = new FakePort()) {
  const serial = fakeSerial([new FakePort(OTHER_SERVICE), port]);
  const transport = serialTransport();
  const open = () => {
    const events: string[] = [];
    const link = transport.open({
      onOpen: () => events.push('open'),
      onMessage: (d) => events.push(String(d)),
      onClose: () => events.push('close'),
    });
    return { link, events };
  };
  return { port, serial, open };
}

describe('serial transport', () => {
  it('opens our service among the PC’s ports; messages go both ways, split anywhere', async () => {
    const { port, serial, open } = rig();
    port.cut = 1;
    const { link, events } = open();
    expect(link.send('too early')).toBe(false);
    await pass(0);
    expect((serial.ports[0] as FakePort).opens).toBe(0);
    expect(link.send('hello')).toBe(true);
    port.pc.send('שלום 👋'.repeat(300));
    port.pc.send('b');
    await pass(0);
    expect(events).toEqual(['open', 'שלום 👋'.repeat(300), 'b']);
    expect(port.got).toEqual(['hello']);
  });

  it('large messages both ways at once arrive whole', async () => {
    const { port, open } = rig();
    const { link, events } = open();
    await pass(0);
    link.send('a'.repeat(200_000));
    port.pc.send('b'.repeat(200_000));
    expect(link.congested).toBe(true);
    await pass(0);
    expect(port.got[0]).toHaveLength(200_000);
    expect(events[1]).toHaveLength(200_000);
    expect(link.congested).toBe(false);
  });

  it('close: the PC gets the CLOSE frame, the port is released and opens again', async () => {
    const { port, open } = rig();
    const first = open();
    await pass(0);
    await first.link.close();
    expect(port.closes).toEqual([1000]);
    expect(port.isOpen).toBe(false);
    expect(first.events).toEqual(['open', 'close']);
    expect(first.link.send('late')).toBe(false);
    const second = open();
    await pass(0);
    expect(second.events).toEqual(['open']);
  });

  it('opening right after a close waits until the port is free', async () => {
    const { port, open } = rig();
    const first = open();
    await pass(0);
    void first.link.close();
    const second = open();
    await pass(0);
    expect(second.events).toEqual(['open']);
    expect(port.opens).toBe(2);
  });

  it.each([
    ['the connection breaks', (p: FakePort) => p.drop()],
    ['the PC closes it', (p: FakePort) => p.pc.close(4401, 'revoked')],
    ['the PC sends nonsense', (p: FakePort) => p.pc['o'].write(new Uint8Array([9, 0, 0]))],
  ])('%s: closed once, and the port is released', async (_name, end) => {
    const { port, open } = rig();
    const { events } = open();
    await pass(0);
    end(port);
    await pass(0);
    expect(events).toEqual(['open', 'close']);
    expect(port.isOpen).toBe(false);
  });

  it('gives up on a PC that went silent, and still releases the port', async () => {
    const { port, open } = rig();
    const { events } = open();
    await pass(0);
    port.silent = true;
    await pass(11_000);
    expect(events).toEqual(['open']);
    await pass(3000);
    expect(events).toEqual(['open', 'close']);
    expect(port.isOpen).toBe(false);
  });

  it('an idle but healthy link stays open', async () => {
    const { open } = rig();
    const { events } = open();
    await pass(60_000);
    expect(events).toEqual(['open']);
  });

  it('a hidden app whose timers slept keeps a healthy link', async () => {
    const { open } = rig();
    const { events } = open();
    await pass(1000);
    setVisibility('hidden');
    const now = performance.now.bind(performance);
    const later = vi.spyOn(performance, 'now').mockImplementation(() => now() + 600_000);
    setVisibility('visible');
    await pass(30_000);
    later.mockRestore();
    expect(events).toEqual(['open']);
  });

  it('coming back to a dead link: asked at once, closed within 8 s', async () => {
    const { port, open } = rig();
    const { events } = open();
    await pass(1000);
    setVisibility('hidden');
    port.silent = true;
    setVisibility('visible');
    await pass(8000);
    expect(events).toEqual(['open', 'close']);
  });

  it('open() fails or no PC was chosen: closed, and the next attempt works', async () => {
    const { port, serial, open } = rig();
    port.onOpen = () => Promise.reject(new DOMException('away', 'NetworkError'));
    const failed = open();
    expect(failed.events).toEqual([]); // never while open() runs
    await pass(0);
    expect(failed.events).toEqual(['close']);
    serial.ports = [new FakePort(OTHER_SERVICE)];
    const none = open();
    await pass(0);
    expect(none.events).toEqual(['close']);
    serial.ports = [port];
    port.onOpen = async () => {};
    const good = open();
    await pass(0);
    expect(good.events).toEqual(['open']);
  });

  it('open() hangs: given up after 10 s; when it succeeds late, the port is closed again', async () => {
    const { port, open } = rig();
    let finish!: () => void;
    port.onOpen = () => new Promise((r) => (finish = r));
    const hung = open();
    await pass(10_000);
    expect(hung.events).toEqual(['close']);
    const next = open();
    await pass(0);
    expect(port.opens).toBe(1); // still waiting for the first
    port.onOpen = async () => {};
    finish();
    await pass(0);
    expect(hung.events).toEqual(['close']);
    expect(next.events).toEqual(['open']);
  });

  it('closed while opening: settles at once, and the port does not stay open', async () => {
    const { port, open } = rig();
    port.onOpen = () => new Promise((r) => setTimeout(r, 2000));
    const { link, events } = open();
    await pass(100);
    await link.close();
    expect(events).toEqual(['close']);
    await pass(2000);
    expect(port.isOpen).toBe(false);
    expect(port.got).toEqual([]);
  });

  it('a listener that throws does not break the link', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const port = new FakePort();
    fakeSerial([port]);
    const got: unknown[] = [];
    const onClose = vi.fn();
    serialTransport().open({
      onOpen: () => {},
      onMessage: (d) => {
        got.push(d);
        if (d === 'a') throw new Error('bug');
      },
      onClose,
    });
    await pass(0);
    port.pc.send('a');
    port.pc.send('b');
    await pass(0);
    expect(got).toEqual(['a', 'b']);
    expect(onClose).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});

describe('choosing a PC', () => {
  it('asks for our service only, and forgets an earlier choice', async () => {
    const old = new FakePort();
    const other = new FakePort(OTHER_SERVICE);
    const chosen = new FakePort();
    const serial = fakeSerial([old, other]);
    const requestPort = vi.fn(async () => {
      serial.ports = [old, other, chosen];
      return chosen;
    });
    serial.requestPort = requestPort;
    expect(await choosePc()).toBe(true);
    expect(requestPort).toHaveBeenCalledWith({
      allowedBluetoothServiceClassIds: [BLUETOOTH_SERVICE_UUID],
      filters: [{ bluetoothServiceClassId: BLUETOOTH_SERVICE_UUID }],
    });
    expect([old.forgotten, other.forgotten, chosen.forgotten]).toEqual([true, false, false]);
  });

  it('cancelled: false; any other failure is reported', async () => {
    const serial = fakeSerial([]);
    expect(await choosePc()).toBe(false);
    serial.requestPort = () => Promise.reject(new DOMException('no tap', 'SecurityError'));
    await expect(choosePc()).rejects.toThrow('no tap');
  });

  it('knows whether Bluetooth is supported and a PC was chosen', async () => {
    expect(bluetoothSupported()).toBe(false);
    expect(await choosePc()).toBe(false);
    const serial = fakeSerial([new FakePort(OTHER_SERVICE)]);
    expect(bluetoothSupported()).toBe(true);
    expect(await bluetoothGranted()).toBe(false);
    serial.ports.push(new FakePort());
    expect(await bluetoothGranted()).toBe(true);
  });
});
