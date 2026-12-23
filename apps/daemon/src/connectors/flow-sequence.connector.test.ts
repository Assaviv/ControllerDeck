import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import { CatalogEntry } from '@controllerdeck/protocol';

// Mock execa: no real key event or process ever reaches the session.
vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: '' }) }));

const { execa } = await import('execa');
const { testContext: createContext } = await import('../test/platform.js');
const { ConnectorError, defineConnector } = await import('./define.js');
const { ConnectorRegistry, loadRegistry } = await import('./registry.js');
const { createInvoker } = await import('../invoke.js');
const { keysCombo } = await import('./keys/combo.connector.js');
const { keysType } = await import('./keys/type.connector.js');
const { flowSequence } = await import('./flow-sequence.connector.js');

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never;

// Stand-in for 03's terminal connector until it lands.
const terminal = defineConnector({
  id: 'terminal.open',
  title: 'Open terminal',
  category: 'Test',
  icon: 'terminal',
  description: 'Test stub',
  params: z.strictObject({}),
  run: async (_p, ctx) => {
    await ctx.exec('ptyxis', ['--new-window']);
  },
});

let gate: (() => void) | undefined;
const failing = defineConnector({
  id: 'test.fail',
  title: 'Fail',
  category: 'Test',
  icon: 'x',
  description: 'Throws',
  params: z.strictObject({ friendly: z.boolean().default(true) }),
  run: async ({ friendly }) => {
    throw friendly ? new ConnectorError('nope') : new Error('secret stack');
  },
});
const slow = defineConnector({
  id: 'test.slow',
  title: 'Slow',
  category: 'Test',
  icon: 'clock',
  description: 'Waits for the test to release it',
  params: z.strictObject({}),
  run: () => new Promise<void>((res) => (gate = res)),
});

const registry = new ConnectorRegistry([
  keysCombo,
  keysType,
  terminal,
  failing,
  slow,
  flowSequence,
]);

function fakeSocket() {
  const sent: Record<string, unknown>[] = [];
  const socket = {
    OPEN: 1,
    readyState: 1,
    send: (s: string) => sent.push(JSON.parse(s)),
  } as unknown as WebSocket;
  return { socket, sent };
}

function setup(tiles: Record<string, { connector: string; params: unknown }> = {}) {
  const invoker = createInvoker({
    registry,
    makeCtx: () => createContext({ log }),
    capacity: 1000,
    resolveTile: (id) => tiles[id],
  });
  return invoker.invoke;
}

const seq = (params: Record<string, unknown>, reqId = 'r') => ({
  type: 'invoke' as const,
  reqId,
  connector: 'flow.sequence',
  params,
});

const calls = () =>
  vi.mocked(execa).mock.calls.map((c) => [c[0], c[1]] as unknown as [string, string[]]);

/** Lets real I/O (the ydotool socket stat) and microtasks run without moving fake time. */
async function until(cond: () => boolean) {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setImmediate(r));
  expect(cond()).toBe(true);
}

const example = {
  steps: [
    { connector: 'terminal.open', params: {} },
    { delayMs: 500 },
    { connector: 'keys.type', params: { text: 'pnpm dev' } },
    { connector: 'keys.combo', params: { combo: 'Enter' } },
  ],
};

let dir: string;
let server: Server;
const savedSocket = process.env.YDOTOOL_SOCKET;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cd-sequence-'));
  // A real (idle) unix socket stands in for ydotoold so the health check passes.
  server = createServer((s) => s.destroy());
  await new Promise<void>((res) => server.listen(join(dir, '.ydotool_socket'), res));
});

afterAll(async () => {
  await new Promise<void>((res) => server.close(() => res()));
  await rm(dir, { recursive: true, force: true });
  if (savedSocket === undefined) delete process.env.YDOTOOL_SOCKET;
  else process.env.YDOTOOL_SOCKET = savedSocket;
});

beforeEach(() => {
  vi.mocked(execa).mockClear();
  process.env.YDOTOOL_SOCKET = join(dir, '.ydotool_socket');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('flow.sequence', () => {
  it('runs the example: open terminal → wait 500ms → type "pnpm dev" → Enter', async () => {
    const invoke = setup();
    const { socket, sent } = fakeSocket();
    const done = invoke(seq(example), socket);

    await until(() => calls().length === 1 && vi.getTimerCount() === 1);
    expect(calls()).toEqual([['ptyxis', ['--new-window']]]);

    await vi.advanceTimersByTimeAsync(499);
    expect(calls()).toHaveLength(1); // still waiting
    await vi.advanceTimersByTimeAsync(1);
    await done;

    expect(calls()).toEqual([
      ['ptyxis', ['--new-window']],
      ['ydotool', ['type', '--file', '-']],
      ['ydotool', ['key', '28:1', '28:0']],
    ]);
    expect(vi.mocked(execa).mock.calls[1]![2]).toMatchObject({ input: 'pnpm dev' });
    expect(sent).toEqual([{ type: 'result', reqId: 'r', ok: true }]);
  });

  it('fails before running anything when a step is invalid', async () => {
    const invoke = setup();
    const { socket, sent } = fakeSocket();
    await invoke(
      seq({
        steps: [
          { connector: 'terminal.open' },
          { delayMs: 100 },
          { connector: 'keys.combo', params: { combo: 'Ctrl+Banana' } },
        ],
      }),
      socket,
    );
    expect(calls()).toEqual([]);
    expect(sent[0]).toMatchObject({ ok: false });
    expect(sent[0]!.error).toMatch(/^step 3: invalid_params: combo: /);

    await invoke(seq({ steps: [{ connector: 'system.shell', params: { cmd: 'rm' } }] }), socket);
    expect(sent[1]).toMatchObject({ ok: false, error: 'step 1: unknown_connector' });
    expect(calls()).toEqual([]);
  });

  it('fails before running anything when a step is not available on the PC', async () => {
    process.env.YDOTOOL_SOCKET = join(dir, 'missing');
    const { socket, sent } = fakeSocket();
    await setup()(seq(example), socket);
    expect(calls()).toEqual([]);
    expect(sent[0]).toMatchObject({ ok: false, error: 'step 3: ydotoold not running' });
  });

  it('names the failing step when it became unavailable on the way', async () => {
    const invoke = setup();
    const { socket, sent } = fakeSocket();
    const done = invoke(seq(example), socket);
    await until(() => vi.getTimerCount() === 1);
    process.env.YDOTOOL_SOCKET = join(dir, 'missing');
    await vi.advanceTimersByTimeAsync(500);
    await done;
    expect(calls()).toEqual([['ptyxis', ['--new-window']]]); // stopped at step 3
    expect(sent[0]).toMatchObject({ ok: false, error: 'step 3: ydotoold not running' });
  });

  it('stopOnError:false keeps going and reports every failed step', async () => {
    const invoke = setup();
    const { socket, sent } = fakeSocket();
    await invoke(
      seq({
        stopOnError: false,
        steps: [
          { connector: 'test.fail' },
          { connector: 'terminal.open' },
          { connector: 'test.fail', params: { friendly: false } },
          { connector: 'terminal.open' },
        ],
      }),
      socket,
    );
    expect(calls()).toEqual([
      ['ptyxis', ['--new-window']],
      ['ptyxis', ['--new-window']],
    ]);
    // A non-ConnectorError stays in the log: the phone only sees "failed".
    expect(sent[0]).toMatchObject({ ok: false, error: 'step 1: nope; step 3: failed' });
  });

  it('stopOnError defaults to true', async () => {
    const invoke = setup();
    const { socket, sent } = fakeSocket();
    await invoke(
      seq({ steps: [{ connector: 'test.fail' }, { connector: 'terminal.open' }] }),
      socket,
    );
    expect(calls()).toEqual([]);
    expect(sent[0]).toMatchObject({ ok: false, error: 'step 1: nope' });
  });

  it('enforces the 20-step limit and the 0–10000ms delay range', () => {
    const step = { connector: 'terminal.open' };
    expect(registry.validateAction('flow.sequence', { steps: Array(20).fill(step) })).toEqual({
      ok: true,
    });
    expect(registry.validateAction('flow.sequence', { steps: Array(21).fill(step) })).toMatchObject(
      { ok: false, error: expect.stringMatching(/^invalid_params: steps: /) },
    );
    expect(registry.validateAction('flow.sequence', { steps: [] }).ok).toBe(false);
    expect(registry.validateAction('flow.sequence', { steps: [{ delayMs: 10_000 }] }).ok).toBe(
      true,
    );
    for (const delayMs of [-1, 10_001, 1.5]) {
      expect(registry.validateAction('flow.sequence', { steps: [{ delayMs }] }).ok).toBe(false);
    }
    // A step is either an action or a delay, never both.
    expect(
      registry.validateAction('flow.sequence', {
        steps: [{ connector: 'terminal.open', delayMs: 5 }],
      }).ok,
    ).toBe(false);
  });

  it('allows nesting to depth 2 and rejects depth 3', async () => {
    const leaf = { connector: 'terminal.open' };
    const depth2 = {
      steps: [leaf, { connector: 'flow.sequence', params: { steps: [leaf, leaf] } }],
    };
    expect(registry.validateAction('flow.sequence', depth2)).toEqual({ ok: true });

    const depth3 = {
      steps: [{ connector: 'flow.sequence', params: depth2 }],
    };
    expect(registry.validateAction('flow.sequence', depth3)).toEqual({
      ok: false,
      error: 'step 1: step 2: sequences can be nested only 2 deep',
    });

    // A nested sequence runs, and its errors name both steps.
    const invoke = setup();
    const { socket, sent } = fakeSocket();
    await invoke(seq(depth2), socket);
    expect(calls()).toHaveLength(3);
    expect(sent[0]).toMatchObject({ ok: true });
    await invoke(
      seq({
        steps: [
          leaf,
          { connector: 'flow.sequence', params: { steps: [{ connector: 'test.fail' }] } },
        ],
      }),
      socket,
    );
    expect(sent[1]).toMatchObject({ ok: false, error: 'step 2: step 1: nope' });
  });

  it('validateAction (the config store validator) rejects an invalid nested step', () => {
    const validate: (c: string, p: unknown) => { ok: boolean } = registry.validateAction;
    expect(
      validate('flow.sequence', {
        steps: [
          {
            connector: 'flow.sequence',
            params: { steps: [{ connector: 'keys.type', params: { text: '' } }] },
          },
        ],
      }),
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^step 1: step 1: invalid_params: text: /),
    });
  });

  it('answers "busy" to a second press of the same sequence while it runs', async () => {
    const invoke = setup();
    const { socket, sent } = fakeSocket();
    const params = { steps: [{ connector: 'test.slow' }] };
    const first = invoke(seq(params, 'a'), socket);
    await until(() => gate !== undefined);

    await invoke(seq(params, 'b'), socket);
    expect(sent).toEqual([{ type: 'result', reqId: 'b', ok: false, error: 'busy' }]);

    // A different sequence (another tile) is not blocked.
    const other = invoke(seq({ steps: [{ connector: 'terminal.open' }] }, 'c'), socket);
    await other;
    expect(sent[1]).toMatchObject({ reqId: 'c', ok: true });

    gate!();
    gate = undefined;
    await first;
    expect(sent[2]).toMatchObject({ reqId: 'a', ok: true });

    // Released once done (also after a failure).
    await invoke(seq({ steps: [{ connector: 'terminal.open' }] }, 'd'), socket);
    expect(sent[3]).toMatchObject({ reqId: 'd', ok: true });
  });

  it('locks tile invokes by tile id: two tiles with the same sequence run side by side', async () => {
    const action = { connector: 'flow.sequence', params: { steps: [{ connector: 'test.slow' }] } };
    const invoke = setup({ t1: action, t2: action });
    const { socket, sent } = fakeSocket();
    const tile = (tileId: string, reqId: string) => ({ type: 'invoke' as const, reqId, tileId });

    const first = invoke(tile('t1', 'a'), socket);
    await until(() => gate !== undefined);
    const release1 = gate!;
    gate = undefined;

    // Same tile again → busy.
    await invoke(tile('t1', 'b'), socket);
    expect(sent).toEqual([{ type: 'result', reqId: 'b', ok: false, error: 'busy' }]);

    // Another tile with the identical action is not blocked.
    const second = invoke(tile('t2', 'c'), socket);
    await until(() => gate !== undefined);
    gate!();
    gate = undefined;
    await second;
    expect(sent[1]).toMatchObject({ reqId: 'c', ok: true });

    release1();
    await first;
    expect(sent[2]).toMatchObject({ reqId: 'a', ok: true });
  });

  it('runStep outside the invoker refuses to run', async () => {
    const ctx = createContext({ log });
    await expect(ctx.runStep('terminal.open', {})).rejects.toThrow('steps_unavailable');
  });
});

describe('flow.sequence catalog entry', () => {
  it('is auto-registered', async () => {
    expect((await loadRegistry()).get('flow.sequence')).toBe(flowSequence);
  });

  it('describes steps as an array of a union, with x-widget: sequence', () => {
    const entry = registry.catalog().find((e) => e.id === 'flow.sequence')!;
    expect(CatalogEntry.safeParse(entry).success).toBe(true);
    const props = entry.paramsSchema.properties as Record<string, Record<string, unknown>>;
    expect(props.steps).toMatchObject({
      type: 'array',
      minItems: 1,
      maxItems: 20,
      'x-widget': 'sequence',
      items: {
        anyOf: [
          {
            type: 'object',
            properties: { connector: { type: 'string' } },
            required: ['connector'],
            additionalProperties: false,
          },
          {
            type: 'object',
            properties: { delayMs: { type: 'integer', minimum: 0, maximum: 10000 } },
            required: ['delayMs'],
            additionalProperties: false,
          },
        ],
      },
    });
    expect(props.stopOnError).toMatchObject({ type: 'boolean', default: true });
    expect(entry.paramsSchema.required).toEqual(['steps']);

    // It round-trips into a working validator (shape only; nested params are checked
    // against their connectors by the daemon).
    const back = z.fromJSONSchema(entry.paramsSchema as never);
    expect(back.safeParse(example).success).toBe(true);
    expect(back.safeParse({ steps: [{ delayMs: 20_000 }] }).success).toBe(false);
    expect(back.safeParse({ steps: Array(21).fill({ delayMs: 1 }) }).success).toBe(false);
    expect(back.safeParse({ steps: [{ connector: 'a.b', shell: true }] }).success).toBe(false);
  });
});
