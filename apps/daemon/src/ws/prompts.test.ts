import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { createPromptBroker } from './prompts.js';

function fakeSocket() {
  const s = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    sent: [] as Record<string, unknown>[],
    send(data: string) {
      s.sent.push(JSON.parse(data) as Record<string, unknown>);
    },
  });
  return s;
}
const asWs = (s: ReturnType<typeof fakeSocket>) => s as unknown as WebSocket;
const promptId = (s: ReturnType<typeof fakeSocket>) => s.sent.at(-1)!.promptId as string;

afterEach(() => vi.useRealTimers());

describe('prompt broker', () => {
  it('sends prompt.request to that socket and resolves with the answer', async () => {
    const b = createPromptBroker();
    const s = fakeSocket();
    const p = b.ask(asWs(s), 'Search Google', 'Search…');
    expect(s.sent).toEqual([
      {
        type: 'prompt.request',
        promptId: expect.any(String),
        title: 'Search Google',
        placeholder: 'Search…',
      },
    ]);
    b.respond({ type: 'prompt.response', promptId: promptId(s), text: 'hi' }, asWs(s));
    await expect(p).resolves.toBe('hi');
    expect(b.size).toBe(0);
    expect(s.listenerCount('close')).toBe(0);
  });

  it('null text → ConnectorError cancelled', async () => {
    const b = createPromptBroker();
    const s = fakeSocket();
    const p = b.ask(asWs(s), 't');
    b.respond({ type: 'prompt.response', promptId: promptId(s), text: null }, asWs(s));
    await expect(p).rejects.toMatchObject({ name: 'ConnectorError', message: 'cancelled' });
  });

  it('times out after 60s → cancelled', async () => {
    vi.useFakeTimers();
    const b = createPromptBroker();
    const s = fakeSocket();
    const p = b.ask(asWs(s), 't');
    const assertion = expect(p).rejects.toThrow('cancelled');
    vi.advanceTimersByTime(59_999);
    expect(b.size).toBe(1);
    vi.advanceTimersByTime(1);
    await assertion;
    expect(b.size).toBe(0);
    // A late answer is ignored.
    b.respond({ type: 'prompt.response', promptId: promptId(s), text: 'late' }, asWs(s));
  });

  it('ignores an answer from another socket and an unknown promptId', async () => {
    const b = createPromptBroker();
    const s = fakeSocket();
    const other = fakeSocket();
    const p = b.ask(asWs(s), 't');
    b.respond({ type: 'prompt.response', promptId: promptId(s), text: 'evil' }, asWs(other));
    b.respond({ type: 'prompt.response', promptId: 'nope', text: 'evil' }, asWs(s));
    expect(b.size).toBe(1);
    b.respond({ type: 'prompt.response', promptId: promptId(s), text: 'good' }, asWs(s));
    await expect(p).resolves.toBe('good');
  });

  it('socket close cancels and cleans up', async () => {
    const b = createPromptBroker();
    const s = fakeSocket();
    const p = b.ask(asWs(s), 't');
    s.emit('close');
    await expect(p).rejects.toThrow('cancelled');
    expect(b.size).toBe(0);
  });

  it('a socket that is not open is cancelled at once', async () => {
    const b = createPromptBroker();
    const s = fakeSocket();
    s.readyState = 3;
    await expect(b.ask(asWs(s), 't')).rejects.toThrow('cancelled');
    expect(s.sent).toEqual([]);
  });
});
