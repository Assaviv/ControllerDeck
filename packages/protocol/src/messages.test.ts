import { describe, expect, it } from 'vitest';
import { ClientMessage, ServerMessage, PROTOCOL_VERSION } from './index.js';

describe('ClientMessage', () => {
  it.each([
    { type: 'hello', v: PROTOCOL_VERSION },
    { type: 'hello', v: PROTOCOL_VERSION, token: 'abc' },
    { type: 'pair.request', deviceName: 'Pixel' },
    { type: 'pair.confirm', code: '012345' },
    { type: 'invoke', reqId: 'r1', connector: 'web.open', params: { url: 'https://x.y' } },
    { type: 'invoke', reqId: 'r1', tileId: 't1' },
    { type: 'catalog.options', reqId: 'r1', connector: 'apps.launch', field: 'app' },
    { type: 'prompt.response', promptId: 'p1', text: 'שלום & #' },
    { type: 'prompt.response', promptId: 'p1', text: null },
  ])('accepts %o', (msg) => {
    expect(ClientMessage.safeParse(msg).success).toBe(true);
  });

  it('allows invoke without params (the daemon treats them as {})', () => {
    const m = ClientMessage.parse({ type: 'invoke', reqId: 'r', connector: 'web.open' });
    expect(m.type === 'invoke' && m.params).toBeUndefined();
  });

  it.each([
    ['unknown type', { type: 'shell', cmd: 'rm -rf /' }],
    ['extra field', { type: 'hello', v: 1, admin: true }],
    ['missing type', { v: 1 }],
    ['bad code', { type: 'pair.confirm', code: '12345' }],
    ['non-digit code', { type: 'pair.confirm', code: '12a456' }],
    ['bad connector id', { type: 'invoke', reqId: 'r', connector: 'rm -rf', params: {} }],
    ['invoke with neither connector nor tileId', { type: 'invoke', reqId: 'r' }],
    ['invoke with both', { type: 'invoke', reqId: 'r', connector: 'web.open', tileId: 't' }],
    ['invoke tile with params', { type: 'invoke', reqId: 'r', tileId: 't', params: {} }],
    ['empty device name', { type: 'pair.request', deviceName: '  ' }],
    ['not an object', 'hello'],
    ['prompt text over 2000', { type: 'prompt.response', promptId: 'p', text: 'x'.repeat(2001) }],
    ['prompt without text', { type: 'prompt.response', promptId: 'p' }],
    ['prompt empty id', { type: 'prompt.response', promptId: '', text: 'x' }],
  ])('rejects %s', (_name, msg) => {
    expect(ClientMessage.safeParse(msg).success).toBe(false);
  });
});

describe('ServerMessage', () => {
  it('accepts result and rejects extra fields', () => {
    expect(ServerMessage.safeParse({ type: 'result', reqId: 'r', ok: true }).success).toBe(true);
    expect(
      ServerMessage.safeParse({ type: 'result', reqId: 'r', ok: true, output: 'hi' }).success,
    ).toBe(true);
    expect(
      ServerMessage.safeParse({ type: 'result', reqId: 'r', ok: true, output: 'x'.repeat(65537) })
        .success,
    ).toBe(false);
    expect(ServerMessage.safeParse({ type: 'result', reqId: 'r', ok: true, x: 1 }).success).toBe(
      false,
    );
  });
});

describe('prompt.request', () => {
  it('accepts a request with and without placeholder; rejects extra fields', () => {
    expect(
      ServerMessage.safeParse({
        type: 'prompt.request',
        promptId: 'p',
        title: 'Search',
        placeholder: 'q',
      }).success,
    ).toBe(true);
    expect(
      ServerMessage.safeParse({ type: 'prompt.request', promptId: 'p', title: 'S' }).success,
    ).toBe(true);
    expect(
      ServerMessage.safeParse({ type: 'prompt.request', promptId: 'p', title: 'S', x: 1 }).success,
    ).toBe(false);
  });
});

describe('config sync messages', () => {
  const config = {
    version: 1,
    rev: 2,
    activeProfileId: 'p',
    profiles: [
      {
        id: 'p',
        name: 'P',
        pages: [{ id: 'g', name: 'G', grid: { cols: 2, rows: 2 }, tiles: [] }],
      },
    ],
    contextRules: [],
    settings: {},
  };

  it.each([{ type: 'config.get' }, { type: 'config.put', config, expectedRev: 2 }])(
    'client accepts %o',
    (msg) => {
      expect(ClientMessage.safeParse(msg).success).toBe(true);
    },
  );

  it.each([
    { type: 'config.get', extra: 1 },
    { type: 'config.put', config },
    { type: 'config.put', config, expectedRev: -1 },
  ])('client rejects %o', (msg) => {
    expect(ClientMessage.safeParse(msg).success).toBe(false);
  });

  it.each([
    { type: 'config', config },
    { type: 'config.ok', rev: 3 },
    { type: 'config.conflict', current: config },
    { type: 'config.invalid', error: 'nope' },
    { type: 'config.updated', config },
  ])('server accepts %o', (msg) => {
    expect(ServerMessage.safeParse(msg).success).toBe(true);
  });

  it('server rejects a config.updated with an invalid config', () => {
    expect(
      ServerMessage.safeParse({ type: 'config.updated', config: { ...config, profiles: [] } })
        .success,
    ).toBe(false);
  });
});
