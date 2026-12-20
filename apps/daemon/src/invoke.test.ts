import { describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { connectors } from './connectors/index.js';
import { createInvoker } from './invoke.js';

function fakeSocket() {
  const sent: Record<string, unknown>[] = [];
  const socket = {
    OPEN: 1,
    readyState: 1,
    send: (s: string) => sent.push(JSON.parse(s)),
  } as unknown as WebSocket;
  return { socket, sent };
}

function setup(opts: { now?: () => number } = {}) {
  const run = vi.fn().mockResolvedValue({});
  const log = { warn: vi.fn() };
  const invoke = createInvoker({ connectors, ctx: { run, log } as never, ...opts });
  return { invoke, run };
}

const inv = (params: Record<string, unknown>, connector = 'web.open', reqId = 'r') => ({
  type: 'invoke' as const,
  reqId,
  connector,
  params,
});

describe('invoke', () => {
  it('runs web.open and replies ok', async () => {
    const { invoke, run } = setup();
    const { socket, sent } = fakeSocket();
    await invoke(inv({ url: 'https://www.google.com' }), socket);
    expect(run).toHaveBeenCalledWith('gio', ['open', 'https://www.google.com']);
    expect(sent).toEqual([{ type: 'result', reqId: 'r', ok: true }]);
  });

  it.each(['file:///etc/passwd', 'javascript:alert(1)'])('refuses %s', async (url) => {
    const { invoke, run } = setup();
    const { socket, sent } = fakeSocket();
    await invoke(inv({ url }), socket);
    expect(run).not.toHaveBeenCalled();
    expect(sent).toEqual([{ type: 'result', reqId: 'r', ok: false, error: 'invalid_params' }]);
  });

  it('refuses unknown connectors', async () => {
    const { invoke } = setup();
    const { socket, sent } = fakeSocket();
    await invoke(inv({}, 'system.shell'), socket);
    expect(sent[0]).toMatchObject({ ok: false, error: 'unknown_connector' });
  });

  it('reports a failing command as ok:false', async () => {
    const { invoke, run } = setup();
    run.mockRejectedValueOnce(new Error('gio: not found'));
    const { socket, sent } = fakeSocket();
    await invoke(inv({ url: 'https://a.b' }), socket);
    expect(sent[0]).toMatchObject({ ok: false, error: 'failed' });
  });

  it('rate-limits to 20 invokes per second per socket', async () => {
    let t = 0;
    const { invoke } = setup({ now: () => t });
    const a = fakeSocket();
    const b = fakeSocket();
    for (let i = 0; i < 21; i++)
      await invoke(inv({ url: 'https://a.b' }, 'web.open', `r${i}`), a.socket);
    expect(a.sent.filter((m) => m.ok)).toHaveLength(20);
    expect(a.sent[20]).toMatchObject({ reqId: 'r20', ok: false, error: 'rate_limited' });

    // Another socket has its own bucket.
    await invoke(inv({ url: 'https://a.b' }), b.socket);
    expect(b.sent[0]).toMatchObject({ ok: true });

    // Refills over time.
    t += 100; // 2 tokens
    await invoke(inv({ url: 'https://a.b' }), a.socket);
    expect(a.sent[21]).toMatchObject({ ok: true });
  });
});
