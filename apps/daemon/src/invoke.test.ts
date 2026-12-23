import { describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import { ConnectorError, defineConnector } from './connectors/define.js';
import { testContext as createContext } from './test/platform.js';
import { ConnectorRegistry } from './connectors/registry.js';
import { webOpen } from './connectors/web-open.connector.js';
import { createInvoker } from './invoke.js';
import type { TileAction } from '@controllerdeck/protocol';

function fakeSocket() {
  const sent: Record<string, unknown>[] = [];
  const socket = {
    OPEN: 1,
    readyState: 1,
    send: (s: string) => sent.push(JSON.parse(s)),
  } as unknown as WebSocket;
  return { socket, sent };
}

const log = { info: vi.fn(), warn: vi.fn() } as never;

const failing = defineConnector({
  id: 'test.fail',
  title: 'Fail',
  category: 'Test',
  icon: 'x',
  description: 'Throws',
  params: z.strictObject({ friendly: z.boolean() }),
  run: async ({ friendly }) => {
    throw friendly ? new ConnectorError('ydotoold not running') : new Error('secret stack');
  },
});

const picker = defineConnector({
  id: 'test.pick',
  title: 'Pick',
  category: 'Test',
  icon: 'list',
  description: 'Has options',
  params: z.strictObject({ app: z.string().meta({ widget: 'app-picker' }) }),
  options: {
    app: async () => [{ value: 'firefox.desktop', label: 'Firefox' }],
  },
  run: async () => {},
});

const echo = defineConnector({
  id: 'test.echo',
  title: 'Echo',
  category: 'Test',
  icon: 'text',
  description: 'Returns output',
  params: z.strictObject({ n: z.int() }),
  run: async ({ n }) => ({ output: 'y'.repeat(n) }),
});

function setup(
  opts: { now?: () => number; resolveTile?: (id: string) => TileAction | undefined } = {},
) {
  const run = vi.fn().mockResolvedValue({ stdout: '', exitCode: 0 });
  const registry = new ConnectorRegistry([webOpen, failing, picker, echo]);
  const invoker = createInvoker({
    registry,
    makeCtx: () => createContext({ log, run }),
    ...opts,
  });
  return { invoke: invoker.invoke, options: invoker.options, run };
}

const inv = (params: Record<string, unknown>, connector = 'web.open', reqId = 'r') => ({
  type: 'invoke' as const,
  reqId,
  connector,
  params,
});

describe('invoke', () => {
  it('runs web.open through the framework and replies ok', async () => {
    const { invoke, run } = setup();
    const { socket, sent } = fakeSocket();
    await invoke(inv({ url: 'https://www.google.com' }), socket);
    expect(run).toHaveBeenCalledWith('gio', ['open', 'https://www.google.com'], {
      ignoreOutput: true,
    });
    expect(sent).toEqual([{ type: 'result', reqId: 'r', ok: true }]);
  });

  it('passes a connector output back in the result, capped at 64 KiB', async () => {
    const { invoke } = setup();
    const { socket, sent } = fakeSocket();
    await invoke(inv({ n: 3 }, 'test.echo'), socket);
    expect(sent[0]).toEqual({ type: 'result', reqId: 'r', ok: true, output: 'yyy' });
    await invoke(inv({ n: 70_000 }, 'test.echo'), socket);
    expect((sent[1]!.output as string).length).toBe(65536);
  });

  it('treats missing params as {}', async () => {
    const { invoke } = setup();
    const { socket, sent } = fakeSocket();
    await invoke({ type: 'invoke', reqId: 'r', connector: 'web.open' }, socket);
    expect(sent[0]).toMatchObject({
      ok: false,
      error: 'invalid_params: url: Invalid input: expected string, received undefined',
    });
  });

  it.each(['file:///etc/passwd', 'javascript:alert(1)'])('refuses %s', async (url) => {
    const { invoke, run } = setup();
    const { socket, sent } = fakeSocket();
    await invoke(inv({ url }), socket);
    expect(run).not.toHaveBeenCalled();
    expect(sent[0]).toMatchObject({ ok: false });
    expect(sent[0]!.error).toMatch(/^invalid_params: url: /);
  });

  it('refuses unknown connectors', async () => {
    const { invoke } = setup();
    const { socket, sent } = fakeSocket();
    await invoke(inv({}, 'system.shell'), socket);
    expect(sent[0]).toMatchObject({ ok: false, error: 'unknown_connector' });
  });

  it('answers tile invokes with tile_actions_unavailable when no config is wired', async () => {
    const { invoke, run } = setup();
    const { socket, sent } = fakeSocket();
    await invoke({ type: 'invoke', reqId: 'r', tileId: 't1' }, socket);
    expect(run).not.toHaveBeenCalled();
    expect(sent[0]).toEqual({
      type: 'result',
      reqId: 'r',
      ok: false,
      error: 'tile_actions_unavailable',
    });
  });

  describe('by tileId', () => {
    const tiles: Record<string, TileAction | undefined> = {
      google: { connector: 'web.open', params: { url: 'https://www.google.com' } },
      label: undefined,
      // Saved before a connector tightened its schema: still refused at run time.
      stale: { connector: 'web.open', params: { url: 'file:///etc/passwd' } },
    };
    const resolveTile = (id: string) => (Object.hasOwn(tiles, id) ? tiles[id] : undefined);

    it("runs the tile's saved action", async () => {
      const { invoke, run } = setup({ resolveTile });
      const { socket, sent } = fakeSocket();
      await invoke({ type: 'invoke', reqId: 'r', tileId: 'google' }, socket);
      expect(run).toHaveBeenCalledWith('gio', ['open', 'https://www.google.com'], {
        ignoreOutput: true,
      });
      expect(sent).toEqual([{ type: 'result', reqId: 'r', ok: true }]);
    });

    it.each(['nope', 'label', '../google', 'GOOGLE'])(
      'refuses unknown or action-less tile %s',
      async (tileId) => {
        const { invoke, run } = setup({ resolveTile });
        const { socket, sent } = fakeSocket();
        await invoke({ type: 'invoke', reqId: 'r', tileId }, socket);
        expect(run).not.toHaveBeenCalled();
        expect(sent[0]).toEqual({ type: 'result', reqId: 'r', ok: false, error: 'unknown_tile' });
      },
    );

    it('re-validates the saved params', async () => {
      const { invoke, run } = setup({ resolveTile });
      const { socket, sent } = fakeSocket();
      await invoke({ type: 'invoke', reqId: 'r', tileId: 'stale' }, socket);
      expect(run).not.toHaveBeenCalled();
      expect(sent[0]).toMatchObject({ ok: false });
    });
  });

  it('reports a failing command as ok:false "failed" without leaking the message', async () => {
    const { invoke, run } = setup();
    run.mockRejectedValueOnce(new Error('gio: not found'));
    const { socket, sent } = fakeSocket();
    await invoke(inv({ url: 'https://a.b' }), socket);
    expect(sent[0]).toMatchObject({ ok: false, error: 'failed' });

    await invoke(inv({ friendly: false }, 'test.fail'), socket);
    expect(sent[1]).toMatchObject({ ok: false, error: 'failed' });
  });

  it('passes ConnectorError messages through', async () => {
    const { invoke } = setup();
    const { socket, sent } = fakeSocket();
    await invoke(inv({ friendly: true }, 'test.fail'), socket);
    expect(sent[0]).toMatchObject({ ok: false, error: 'ydotoold not running' });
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

describe('catalog.options', () => {
  const opt = (connector: string, field: string) => ({
    type: 'catalog.options' as const,
    reqId: 'o1',
    connector,
    field,
  });

  it('round-trips an options provider', async () => {
    const { options } = setup();
    const { socket, sent } = fakeSocket();
    await options(opt('test.pick', 'app'), socket);
    expect(sent).toEqual([
      {
        type: 'catalog.options.result',
        reqId: 'o1',
        items: [{ value: 'firefox.desktop', label: 'Firefox' }],
      },
    ]);
  });

  it.each([
    ['test.pick', 'nope', 'unknown_field'],
    ['test.pick', 'toString', 'unknown_field'],
    ['nope.nope', 'app', 'unknown_connector'],
  ])('%s/%s → %s', async (connector, field, error) => {
    const { options } = setup();
    const { socket, sent } = fakeSocket();
    await options(opt(connector, field), socket);
    expect(sent[0]).toMatchObject({ items: [], error });
  });
});
