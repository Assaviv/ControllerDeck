// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ServerMessage } from '@controllerdeck/protocol';
import { ConnectionBadge } from '../ui/ConnectionBadge';
import { createStatusSync } from '../state/status';
import { connectionStore } from './connection';
import { FakePort, fakeSerial, removeSerial, setVisibility } from './serial.fixture';
import { DeckSocket } from './socket';

// The socket over a fake cable (WebSocket + fetch) and a fake Bluetooth port. Each PC side
// answers `hello` like the daemon does.

const HELLO_OK = JSON.stringify({ type: 'hello.ok', deviceId: 'd' });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** The cable: in or out. `hang` = plugged in, but nobody answers. */
let cable: 'in' | 'out' | 'hang';
let wss: FakeWs[];
/** What the PC does with a message that came by cable. */
let onCable: (ws: FakeWs, text: string) => void;

class FakeWs {
  static OPEN = 1;
  readyState = 0;
  got: string[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: () => void;
  constructor() {
    wss.push(this);
    setTimeout(() => {
      if (cable === 'out') this.end();
      if (cable !== 'in' || this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.();
    }, 1);
  }
  send(text: string) {
    this.got.push(text);
    setTimeout(() => onCable(this, text), 1);
  }
  close() {
    setTimeout(() => this.end(), 1);
  }
  end() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
}
const live = () => wss.filter((w) => w.readyState === 1);
const pullCable = () => {
  cable = 'out';
  live().forEach((w) => w.end());
};

let port: FakePort;
let serial: ReturnType<typeof fakeSerial>;
const fetchHead = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  cable = 'in';
  wss = [];
  onCable = (ws, text) => {
    if (cable !== 'in') return;
    const msg = JSON.parse(text);
    if (msg.type === 'hello') ws.onmessage?.({ data: HELLO_OK });
    // An unknown connector is refused at once: the deck uses that to see if we are still here.
    const refusal = { type: 'result', reqId: msg.reqId, ok: false, error: 'unknown_connector' };
    if (msg.connector === 'deck.probe') ws.onmessage?.({ data: JSON.stringify(refusal) });
  };
  vi.stubGlobal('WebSocket', FakeWs);
  fetchHead.mockReset().mockImplementation(async () => {
    if (cable !== 'in') throw new TypeError('Failed to fetch');
    return { ok: true };
  });
  vi.stubGlobal('fetch', fetchHead);
  port = new FakePort();
  port.onPcMessage = (text) => {
    if (JSON.parse(text).type === 'hello') port.pc.send(HELLO_OK);
  };
  serial = fakeSerial([port]);
  connectionStore.setState(connectionStore.getInitialState(), true);
});
afterEach(async () => {
  cleanup();
  setVisibility('visible');
  removeSerial();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A started socket that signs in like the app; `states` records every change. */
function start(mode: 'auto' | 'usb' | 'bluetooth' = 'auto') {
  const s = new DeckSocket('ws://pc');
  const states: string[] = [];
  s.onState((st) => states.push(st));
  s.onOpen(() => s.send({ type: 'hello', v: 1, token: 't' }));
  s.setMode(mode);
  s.start();
  return { s, states };
}
const active = () => connectionStore.getState().active;

describe('by cable, no PC chosen for Bluetooth', () => {
  beforeEach(() => void (serial.ports = []));

  it('connects, runs an action and fails it when the cable is pulled', async () => {
    const { s, states } = start();
    await pass(5);
    expect(states).toEqual(['connecting', 'open']);
    expect(active()).toBe('usb');
    expect(s.congested).toBe(false);
    const run = s.invokeTile('t1');
    const { reqId } = JSON.parse(live()[0]!.got[1]!);
    live()[0]!.onmessage!({ data: JSON.stringify({ type: 'result', reqId, ok: true }) });
    expect(await run).toMatchObject({ ok: true });
    const lost = expect(s.invokeTile('t1')).rejects.toThrow('disconnected');
    pullCable();
    await lost;
    expect(active()).toBe(null);
    await expect(s.invokeTile('t1')).rejects.toThrow('disconnected');
  });

  it('notices within 10 s a pulled cable that nobody reported, and comes back', async () => {
    const { s, states } = start();
    await pass(60_000);
    expect(states).toEqual(['connecting', 'open']); // silent, but it answers
    cable = 'hang';
    await pass(10_000);
    expect(states.slice(2)).toContain('closed');
    expect(active()).toBe(null);
    await expect(s.invokeTile('t1')).rejects.toThrow('disconnected');
  });

  it('a cable that is back before anyone noticed gets a new connection', async () => {
    start();
    await pass(5);
    const dead = live()[0]!;
    onCable = (
      (answer) => (ws, text) =>
        void (ws !== dead && answer(ws, text))
    )(onCable);
    await pass(15_000);
    expect(live()).toHaveLength(1);
    expect(live()[0]).not.toBe(dead);
    expect(active()).toBe('usb');
  });

  it('checks at once when the app comes back, and not while it is hidden', async () => {
    const { states } = start();
    await pass(5);
    setVisibility('hidden');
    cable = 'hang';
    await pass(30_000);
    expect(states).toEqual(['connecting', 'open']);
    setVisibility('visible');
    await pass(3_000);
    expect(states[2]).toBe('closed');
  });

  it('retries after 250 ms, doubling up to 5 s, and at once when the app comes back', async () => {
    cable = 'out';
    const { states } = start();
    await pass(1);
    expect(states).toEqual(['connecting', 'closed']);
    for (const ms of [250, 500, 1000, 2000, 4000, 5000, 5000]) {
      const n = wss.length;
      await pass(ms - 1);
      expect(wss).toHaveLength(n);
      await pass(2);
      expect(wss).toHaveLength(n + 1);
    }
    setVisibility('visible');
    expect(wss).toHaveLength(9);
    expect(port.opens).toBe(0);
    expect(fetchHead).not.toHaveBeenCalled();
  });

  it('a cable that does not answer is waited for', async () => {
    cable = 'hang';
    start();
    await pass(60_000);
    expect(wss).toHaveLength(1);
  });
});

it('set to usb: never touches navigator.serial', async () => {
  const { s } = start('usb');
  await pass(20_000);
  pullCable();
  await pass(20_000);
  setVisibility('visible');
  s.retryNow();
  await pass(20_000);
  expect(serial.touched).toBe(0);
  expect(connectionStore.getState().granted).toBe(false);
});

describe('auto', () => {
  it('starts on Bluetooth when the cable is out, without saying "closed" in between', async () => {
    cable = 'out';
    connectionStore.setState({ granted: true });
    const { states } = start();
    await pass(10);
    expect(states).toEqual(['connecting', 'open']);
    expect(active()).toBe('bluetooth');
  });

  it('starts on Bluetooth before it knows that a PC was chosen', async () => {
    cable = 'out';
    start();
    await pass(300);
    expect(active()).toBe('bluetooth');
  });

  it('a cable that does not answer gives way after 3 s', async () => {
    cable = 'hang';
    start();
    await pass(3010);
    expect(active()).toBe('bluetooth');
    expect(live()).toHaveLength(0);
  });

  it('cable pulled during an action: it fails, runs once, and Bluetooth takes over at once', async () => {
    const { s } = start();
    await pass(10);
    const lost = expect(s.invokeTile('t1')).rejects.toThrow('disconnected');
    pullCable();
    await lost;
    await pass(10);
    expect(active()).toBe('bluetooth');
    await pass(3000);
    const invokes = [...wss.flatMap((w) => w.got), ...port.got].filter((t) => t.includes('invoke'));
    expect(invokes).toHaveLength(1);
  });

  it('a PC that hangs up right after connecting is retried with the usual pause', async () => {
    onCable = (ws) => ws.end();
    start();
    await pass(1000);
    expect(wss.length).toBeLessThan(5);
    expect(port.opens).toBe(0);
  });

  it('goes back to the cable; the PC hears the Bluetooth close before the new hello', async () => {
    const { states } = start();
    await pass(10);
    pullCable();
    await pass(10);
    states.length = 0;
    cable = 'in';
    let openAtHello: boolean | undefined;
    onCable = (ws) => {
      openAtHello = port.isOpen || port.closes.length === 0;
      ws.onmessage?.({ data: HELLO_OK });
    };
    await pass(5100);
    expect(active()).toBe('usb');
    expect(openAtHello).toBe(false);
    expect(states).not.toContain('closed');
    expect(fetchHead).toHaveBeenLastCalledWith('/', expect.objectContaining({ method: 'HEAD' }));
  });

  it('waits for an action, a finger or an edit, and does not look while hidden', async () => {
    const { s } = start();
    await pass(10);
    pullCable();
    await pass(10);
    cable = 'in';
    const answer = s.invokeTile('t1', 60_000);
    await pass(12_000);
    expect(active()).toBe('bluetooth');
    const { reqId } = JSON.parse(port.got.at(-1)!);
    port.pc.send(JSON.stringify({ type: 'result', reqId, ok: true }));
    expect(await answer).toMatchObject({ ok: true });
    s.busy = () => true;
    await pass(12_000);
    s.busy = () => false;
    setVisibility('hidden');
    await pass(12_000);
    expect(active()).toBe('bluetooth');
    expect(fetchHead).not.toHaveBeenCalled();
    setVisibility('visible');
    await pass(5100);
    expect(active()).toBe('usb');
  });

  it('an action started while the cable was being checked keeps Bluetooth', async () => {
    const { s } = start();
    await pass(10);
    pullCable();
    await pass(10);
    let answer!: (r: unknown) => void;
    fetchHead.mockImplementation(() => new Promise((r) => (answer = r)));
    await pass(5000);
    s.invokeTile('t1').catch(() => {});
    answer({ ok: true });
    await pass(10);
    expect(active()).toBe('bluetooth');
  });

  it('does not leave while a pairing code may be on its way', async () => {
    cable = 'out';
    port.onPcMessage = () => {};
    connectionStore.setState({ granted: true });
    start();
    await pass(10);
    cable = 'in';
    await pass(12_000);
    expect(active()).toBe('bluetooth');
  });

  it('the cable wins over a Bluetooth attempt that hangs', async () => {
    cable = 'out';
    port.onOpen = () => new Promise(() => {});
    connectionStore.setState({ granted: true });
    start();
    await pass(1000);
    cable = 'in';
    await pass(5000);
    expect(active()).toBe('usb');
  });

  it('status values are gone in between, so Claude’s "done" is new again, not a change', async () => {
    const { s } = start();
    const sync = createStatusSync(s);
    sync.acquire('clock' as never);
    const release = sync.acquire('claude');
    await pass(10);
    const claude = { sessions: [] };
    const patch = JSON.stringify({ type: 'state.patch', key: 'claude', value: claude });
    const seen: unknown[] = [];
    live()[0]!.onmessage!({ data: patch });
    expect(sync.values.getState().values.claude).toBeDefined();
    sync.values.subscribe((v) => seen.push(v.values.claude));
    pullCable();
    await pass(10);
    expect(port.got.some((t) => t.includes('state.subscribe'))).toBe(true);
    port.pc.send(patch);
    await pass(10);
    expect(seen[0]).toBeUndefined();
    expect(seen.at(-1)).toBeDefined();
    seen.length = 0;
    cable = 'in';
    await pass(5100);
    expect(active()).toBe('usb');
    expect(seen).not.toHaveLength(0);
    expect(seen.every((v) => v === undefined)).toBe(true);
    release();
  });
});

describe('bluetooth only', () => {
  it('ignores the cable, reconnects after a drop, and says so while it is away', async () => {
    const { states } = start('bluetooth');
    await pass(10);
    expect(active()).toBe('bluetooth');
    port.onOpen = () => Promise.reject(new DOMException('away', 'NetworkError'));
    port.drop();
    await pass(2000);
    expect(states.at(-1)).toBe('closed');
    render(<ConnectionBadge state="closed" />);
    expect(screen.getByRole('status').textContent).toBe('Bluetooth not connected');
    expect(screen.getByRole('button', { name: 'Connect' })).toBeTruthy();
    port.onOpen = async () => {};
    await pass(5000);
    expect(active()).toBe('bluetooth');
    expect(wss).toHaveLength(0);
    expect(fetchHead).not.toHaveBeenCalled();
  });

  it('version_mismatch: asks for the cable once, retries slowly and looks for an update', async () => {
    const update = vi.fn(async () => {});
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: async () => ({ update }) },
    });
    port.onPcMessage = () => {
      port.pc.send(JSON.stringify({ type: 'error', code: 'version_mismatch' } as ServerMessage));
      port.pc.close(1008, 'version mismatch');
    };
    start('bluetooth');
    await pass(4000);
    expect(port.opens).toBe(1);
    expect(update).toHaveBeenCalledTimes(1);
    render(<ConnectionBadge state="closed" />);
    expect(screen.getByRole('status').textContent).toBe('Plug in the cable once to update the app');
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
    port.onPcMessage = () => port.pc.send(HELLO_OK);
    await pass(2000);
    expect(connectionStore.getState()).toMatchObject({ outdated: false, active: 'bluetooth' });
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  });
});

describe('changing the setting, and choosing a PC', () => {
  it('moves at once between the connections, one at a time', async () => {
    const { s } = start();
    await pass(10);
    s.setMode('bluetooth');
    await pass(10);
    expect(active()).toBe('bluetooth');
    expect(live()).toHaveLength(0);
    s.setMode('usb');
    await pass(10);
    expect(active()).toBe('usb');
    expect(port.isOpen).toBe(false);
    s.setMode('auto');
    await pass(10);
    expect(wss).toHaveLength(2);
  });

  it('choose(): connects right away; cancelled changes nothing', async () => {
    cable = 'out';
    serial.ports = [];
    const { s } = start();
    await pass(10_000);
    expect(await s.choose()).toBe(false);
    expect(connectionStore.getState()).toMatchObject({ granted: false, active: null });
    serial.requestPort = async () => (serial.ports = [port])[0]!;
    expect(await s.choose()).toBe(true);
    await pass(10);
    expect(connectionStore.getState()).toMatchObject({ granted: true, active: 'bluetooth' });
  });
});
