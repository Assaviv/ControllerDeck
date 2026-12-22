import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import type { InputMessage } from '@controllerdeck/protocol';
import {
  BUTTON_CODES,
  EV_KEY,
  EV_REL,
  EV_SYN,
  REL_HWHEEL,
  REL_WHEEL,
  REL_X,
  REL_Y,
  type InputEvent,
} from '../platform/linux/events.js';
import { recordingPointer } from '../test/platform.js';
import { CLICK_GAP_MS, FLUSH_MS, InputService, MAX_POINTER, MAX_SCROLL } from './service.js';

const SYN: InputEvent = { type: EV_SYN, code: 0, value: 0 };
const rel = (code: number, value: number): InputEvent => ({ type: EV_REL, code, value });
const key = (code: number, value: number): InputEvent => ({ type: EV_KEY, code, value });

/** A socket stand-in that records what the service sends back. */
const fakeSocket = () => {
  const sent: unknown[] = [];
  const s = { OPEN: 1, readyState: 1, send: (d: string) => sent.push(JSON.parse(d)) };
  return { socket: s as unknown as WebSocket, sent };
};

let writes: InputEvent[][];
let svc: InputService;
let typeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;
const pointer = recordingPointer((e) => void writes.push([...e]));
const a = fakeSocket();
const b = fakeSocket();
const send = (msg: InputMessage, s = a.socket) => svc.handle(msg, s);
const all = () => writes.flat();

beforeEach(() => {
  vi.useFakeTimers();
  writes = [];
  typeText = vi.fn(async () => {});
  svc = new InputService({
    pointer: () => pointer,
    typeText,
    log: { warn: vi.fn() } as never,
    now: Date.now,
  });
});
afterEach(() => {
  svc.close();
  vi.useRealTimers();
});

describe('InputService', () => {
  it('applies the first move at once, then coalesces until the next flush', () => {
    send({ type: 'input.pointer', dx: 5, dy: -3 });
    expect(writes).toEqual([[rel(REL_X, 5), rel(REL_Y, -3), SYN]]);
    send({ type: 'input.pointer', dx: 2, dy: 0 });
    send({ type: 'input.pointer', dx: 3, dy: 1 });
    expect(writes).toHaveLength(1); // waiting out the flush interval
    vi.advanceTimersByTime(FLUSH_MS);
    expect(writes[1]).toEqual([rel(REL_X, 5), rel(REL_Y, 1), SYN]);
  });

  it('clamps each delta and each flush to ±200, so a stall never bursts', () => {
    send({ type: 'input.pointer', dx: 5000, dy: -5000 });
    expect(writes[0]).toEqual([rel(REL_X, MAX_POINTER), rel(REL_Y, -MAX_POINTER), SYN]);
    // Thirty frames delivered at once after a stall: still one capped move.
    for (let i = 0; i < 30; i++) send({ type: 'input.pointer', dx: 150, dy: 0 });
    vi.advanceTimersByTime(FLUSH_MS);
    expect(writes[1]).toEqual([rel(REL_X, MAX_POINTER), SYN]);
    vi.advanceTimersByTime(1000);
    expect(writes).toHaveLength(2); // nothing left queued
  });

  it('carries fractions within a gesture and drops them after a pause', () => {
    send({ type: 'input.pointer', dx: 0.6, dy: 0 });
    expect(writes).toEqual([]);
    vi.advanceTimersByTime(16);
    send({ type: 'input.pointer', dx: 0.6, dy: 0 });
    expect(writes).toEqual([[rel(REL_X, 1), SYN]]);
    vi.advanceTimersByTime(1000); // 0.2 px left over, then a pause
    send({ type: 'input.pointer', dx: 0.9, dy: 0 });
    expect(writes).toHaveLength(1);
  });

  it('scrolls in whole notches: dy down = negative wheel, clamped to ±10', () => {
    send({ type: 'input.scroll', dx: 0, dy: 2 });
    expect(writes[0]).toEqual([rel(REL_WHEEL, -2), SYN]);
    vi.advanceTimersByTime(FLUSH_MS);
    send({ type: 'input.scroll', dx: -1, dy: -99 });
    expect(writes[1]).toEqual([rel(REL_HWHEEL, -1), rel(REL_WHEEL, MAX_SCROLL), SYN]);
  });

  it('a click presses, then releases after a short gap; pending motion goes first', () => {
    send({ type: 'input.pointer', dx: 10, dy: 0 });
    send({ type: 'input.pointer', dx: 4, dy: 0 }); // waiting for the next flush
    send({ type: 'input.button', button: 'left', state: 'click' });
    expect(writes.slice(1)).toEqual([
      [rel(REL_X, 4), SYN],
      [key(BUTTON_CODES.left, 1), SYN],
    ]);
    vi.advanceTimersByTime(CLICK_GAP_MS);
    expect(writes.at(-1)).toEqual([key(BUTTON_CODES.left, 0), SYN]);
  });

  it('a second click right away releases the first one before pressing again', () => {
    send({ type: 'input.button', button: 'right', state: 'click' });
    send({ type: 'input.button', button: 'right', state: 'click' });
    expect(all().filter((e) => e.type === EV_KEY)).toEqual([
      key(BUTTON_CODES.right, 1),
      key(BUTTON_CODES.right, 0),
      key(BUTTON_CODES.right, 1),
    ]);
  });

  it('releases a held button (drag lock) when its socket closes, not another socket', () => {
    send({ type: 'input.button', button: 'left', state: 'down' });
    send({ type: 'input.button', button: 'middle', state: 'down' }, b.socket);
    writes = [];
    svc.drop(a.socket);
    expect(writes).toEqual([[key(BUTTON_CODES.left, 0), SYN]]);
    svc.drop(a.socket); // twice: nothing more
    expect(writes).toHaveLength(1);
    send({ type: 'input.button', button: 'middle', state: 'up' }, b.socket);
    writes = [];
    svc.drop(b.socket); // already released by its own up
    expect(writes).toEqual([]);
  });

  it('close() releases every held button', () => {
    send({ type: 'input.button', button: 'left', state: 'down' });
    writes = [];
    svc.close();
    expect(writes).toEqual([[key(BUTTON_CODES.left, 0), SYN]]);
  });

  it('types texts one at a time, in order, and reports a failure to that socket', async () => {
    let finishFirst!: () => void;
    typeText.mockImplementationOnce(() => new Promise<void>((r) => (finishFirst = r)));
    typeText.mockRejectedValueOnce(new Error('ydotoold not running'));
    send({ type: 'input.text', text: 'one' });
    send({ type: 'input.text', text: 'two' }, b.socket);
    await vi.advanceTimersByTimeAsync(0);
    expect(typeText.mock.calls).toEqual([['one']]);
    finishFirst();
    await vi.advanceTimersByTimeAsync(0);
    expect(typeText.mock.calls).toEqual([['one'], ['two']]);
    expect(b.sent).toEqual([
      { type: 'error', code: 'input_failed', message: 'ydotoold not running' },
    ]);
    expect(a.sent).toEqual([]);
  });

  it('tells the phone that is using it when ydotoold is unreachable, at most every 5s', () => {
    send({ type: 'input.pointer', dx: 1, dy: 1 });
    svc.reportUnavailable('ydotoold not running');
    svc.reportUnavailable('ydotoold not running');
    expect(a.sent).toEqual([
      { type: 'error', code: 'input_unavailable', message: 'ydotoold not running' },
    ]);
    vi.advanceTimersByTime(5000);
    svc.reportUnavailable('helper exited');
    expect(a.sent).toHaveLength(2);
  });
});
