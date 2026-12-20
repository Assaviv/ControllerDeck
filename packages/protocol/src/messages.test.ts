import { describe, expect, it } from 'vitest';
import { ClientMessage, ServerMessage, PROTOCOL_VERSION } from './index.js';

describe('ClientMessage', () => {
  it.each([
    { type: 'hello', v: PROTOCOL_VERSION },
    { type: 'hello', v: PROTOCOL_VERSION, token: 'abc' },
    { type: 'pair.request', deviceName: 'Pixel' },
    { type: 'pair.confirm', code: '012345' },
    { type: 'invoke', reqId: 'r1', connector: 'web.open', params: { url: 'https://x.y' } },
  ])('accepts %o', (msg) => {
    expect(ClientMessage.safeParse(msg).success).toBe(true);
  });

  it('defaults invoke params to {}', () => {
    const m = ClientMessage.parse({ type: 'invoke', reqId: 'r', connector: 'web.open' });
    expect(m.type === 'invoke' && m.params).toEqual({});
  });

  it.each([
    ['unknown type', { type: 'shell', cmd: 'rm -rf /' }],
    ['extra field', { type: 'hello', v: 1, admin: true }],
    ['missing type', { v: 1 }],
    ['bad code', { type: 'pair.confirm', code: '12345' }],
    ['non-digit code', { type: 'pair.confirm', code: '12a456' }],
    ['bad connector id', { type: 'invoke', reqId: 'r', connector: 'rm -rf', params: {} }],
    ['empty device name', { type: 'pair.request', deviceName: '  ' }],
    ['not an object', 'hello'],
  ])('rejects %s', (_name, msg) => {
    expect(ClientMessage.safeParse(msg).success).toBe(false);
  });
});

describe('ServerMessage', () => {
  it('accepts result and rejects extra fields', () => {
    expect(ServerMessage.safeParse({ type: 'result', reqId: 'r', ok: true }).success).toBe(true);
    expect(ServerMessage.safeParse({ type: 'result', reqId: 'r', ok: true, x: 1 }).success).toBe(
      false,
    );
  });
});
