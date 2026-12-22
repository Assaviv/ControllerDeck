import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';

// Mock execa: no real key event ever reaches the session.
vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: '' }) }));

const { execa } = await import('execa');
const { testContext: createContext } = await import('../../test/platform.js');
const { ConnectorRegistry } = await import('../registry.js');
const { createInvoker } = await import('../../invoke.js');
const { keysCombo } = await import('./combo.connector.js');
const { KEY_NAMES } = await import('./names.js');
const { keysType } = await import('./type.connector.js');
const { comboArgs, KEY_CODES, parseCombo } = await import('../../platform/linux/keymap.js');
const { sendCombo, ydotoolSocket } = await import('../../platform/linux/ydotool.js');

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never;
const ctx = createContext({ log });

type Call = [string, string[], Record<string, unknown>];
const lastCall = () => vi.mocked(execa).mock.calls.at(-1) as unknown as Call;

let dir: string;
let socketPath: string;
let server: Server;
const savedSocket = process.env.YDOTOOL_SOCKET;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cd-ydotool-'));
  socketPath = join(dir, '.ydotool_socket');
  // A real (idle) unix socket stands in for ydotoold so the health check passes.
  server = createServer((s) => s.destroy());
  await new Promise<void>((res) => server.listen(socketPath, res));
});

afterAll(async () => {
  await new Promise<void>((res) => server.close(() => res()));
  await rm(dir, { recursive: true, force: true });
  if (savedSocket === undefined) delete process.env.YDOTOOL_SOCKET;
  else process.env.YDOTOOL_SOCKET = savedSocket;
});

beforeEach(() => {
  vi.mocked(execa).mockClear();
  process.env.YDOTOOL_SOCKET = socketPath;
});

describe('keymap', () => {
  it('parses Ctrl+Shift+T and builds press/release args', () => {
    const r = parseCombo('Ctrl+Shift+T');
    expect(r).toEqual({ ok: true, codes: [29, 42, 20] });
    expect(comboArgs([29, 42, 20])).toEqual(['29:1', '42:1', '20:1', '20:0', '42:0', '29:0']);
  });

  it.each([
    ['Alt+Left', [56, 105]],
    ['alt + right', [56, 106]],
    ['Super', [125]],
    ['F12', [88]],
    ['Ctrl+0', [29, 11]],
    ['Ctrl+.', [29, 52]],
    ['Ctrl+Alt+Delete', [29, 56, 111]],
    ['F24', [194]],
  ])('%s → %j', (combo, codes) => {
    expect(parseCombo(combo)).toEqual({ ok: true, codes });
  });

  it('has a Linux code for every key name, and no others', () => {
    expect([...KEY_CODES.keys()].sort()).toEqual([...KEY_NAMES].sort());
  });

  it.each(['Ctrl+Banana', '', 'Ctrl+', '+', 'Ctrl+Ctrl', 'A+B+C+D+E+F+G', 'Ctrl;rm -rf'])(
    'rejects %j',
    (combo) => {
      expect(parseCombo(combo).ok).toBe(false);
    },
  );
});

describe('keys.combo', () => {
  it('rejects Ctrl+Banana at validation', () => {
    const r = keysCombo.params.safeParse({ combo: 'Ctrl+Banana' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('Unknown key "Banana"');
    const reg = new ConnectorRegistry([keysCombo]);
    expect(reg.validateAction('keys.combo', { combo: 'Ctrl+Banana' })).toEqual({
      ok: false,
      error: 'invalid_params: combo: Unknown key "Banana"',
    });
  });

  it('rejects extra params', () => {
    expect(keysCombo.params.safeParse({ combo: 'Alt+Left', x: 1 }).success).toBe(false);
  });

  it('runs ydotool key with exact argv, shell:false and YDOTOOL_SOCKET', async () => {
    await keysCombo.run({ combo: 'Ctrl+Shift+T' }, ctx);
    expect(execa).toHaveBeenCalledTimes(1);
    const [file, args, opts] = lastCall();
    expect(file).toBe('ydotool');
    expect(args).toEqual(['key', '29:1', '42:1', '20:1', '20:0', '42:0', '29:0']);
    expect(opts.shell).toBe(false);
    expect(opts.env).toEqual({ YDOTOOL_SOCKET: socketPath });
    expect(opts.stdin).toBe('ignore');
  });

  it('sendCombo accepts pre-parsed codes', async () => {
    await sendCombo(ctx, [56, 105]);
    expect(lastCall()[1]).toEqual(['key', '56:1', '105:1', '105:0', '56:0']);
  });

  it('exposes the key-combo widget in the catalog', () => {
    const schema = new ConnectorRegistry([keysCombo]).catalog()[0]?.paramsSchema as {
      properties: { combo: Record<string, unknown> };
    };
    expect(schema.properties.combo['x-widget']).toBe('key-combo');
  });
});

describe('keys.type', () => {
  it('sends the text on stdin, never in argv', async () => {
    const text = 'hello world; $(rm -rf ~)';
    await keysType.run({ text }, ctx);
    const [file, args, opts] = lastCall();
    expect(file).toBe('ydotool');
    expect(args).toEqual(['type', '--file', '-']);
    expect(args.join(' ')).not.toContain('hello');
    expect(opts.input).toBe(text);
    expect(opts.shell).toBe(false);
    expect(opts.env).toEqual({ YDOTOOL_SOCKET: socketPath });
  });

  it('logs the text length only', async () => {
    const info = vi.fn();
    const c = createContext({ log: { info, warn: vi.fn() } as never });
    await keysType.run({ text: 'secret-password' }, c);
    expect(JSON.stringify(info.mock.calls)).not.toContain('secret-password');
  });

  it('limits text to 2000 chars', () => {
    expect(keysType.params.safeParse({ text: 'a'.repeat(2000) }).success).toBe(true);
    expect(keysType.params.safeParse({ text: 'a'.repeat(2001) }).success).toBe(false);
    expect(keysType.params.safeParse({ text: '' }).success).toBe(false);
  });
});

describe('ydotoold health check', () => {
  function fakeSocket() {
    const sent: Record<string, unknown>[] = [];
    const socket = {
      OPEN: 1,
      readyState: 1,
      send: (d: string) => sent.push(JSON.parse(d) as Record<string, unknown>),
    } as unknown as WebSocket;
    return { socket, sent };
  }

  it('missing socket → invoke ok:false "ydotoold not running", nothing spawned', async () => {
    process.env.YDOTOOL_SOCKET = join(dir, 'nope');
    const invoker = createInvoker({
      registry: new ConnectorRegistry([keysCombo, keysType]),
      makeCtx: () => ctx,
    });
    const { socket, sent } = fakeSocket();
    await invoker.invoke(
      { type: 'invoke', reqId: 'r1', connector: 'keys.combo', params: { combo: 'Alt+Left' } },
      socket,
    );
    await invoker.invoke(
      { type: 'invoke', reqId: 'r2', connector: 'keys.type', params: { text: 'hi' } },
      socket,
    );
    expect(sent).toMatchObject([
      { reqId: 'r1', ok: false, error: 'ydotoold not running' },
      { reqId: 'r2', ok: false, error: 'ydotoold not running' },
    ]);
    expect(execa).not.toHaveBeenCalled();
  });

  it('a regular file at the socket path is not a running ydotoold', async () => {
    const file = join(dir, 'plain');
    await writeFile(file, '');
    process.env.YDOTOOL_SOCKET = file;
    await expect(keysCombo.run({ combo: 'Alt+Left' }, ctx)).rejects.toThrow('ydotoold not running');
  });

  it('missing ydotool binary → "ydotool not installed"', async () => {
    vi.mocked(execa).mockRejectedValueOnce(Object.assign(new Error('spawn'), { code: 'ENOENT' }));
    await expect(keysCombo.run({ combo: 'Alt+Left' }, ctx)).rejects.toThrow(
      'ydotool not installed',
    );
  });

  it('defaults the socket to $XDG_RUNTIME_DIR/.ydotool_socket', () => {
    expect(ydotoolSocket({ XDG_RUNTIME_DIR: '/run/user/1000' })).toBe(
      '/run/user/1000/.ydotool_socket',
    );
    expect(ydotoolSocket({ YDOTOOL_SOCKET: '/x', XDG_RUNTIME_DIR: '/r' })).toBe('/x');
  });
});
