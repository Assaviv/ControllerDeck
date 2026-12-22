import { describe, expect, it } from 'vitest';
import {
  ClientMessage,
  KeyboardProps,
  MAX_INPUT_TEXT,
  ServerMessage,
  TILE_TYPES,
  TrackpadProps,
  enabledTileTypes,
  isInputMessage,
} from './index.js';

describe('input.* messages', () => {
  it.each([
    { type: 'input.pointer', dx: 3, dy: -4.5 },
    { type: 'input.pointer', dx: 0, dy: 0 },
    { type: 'input.button', button: 'left', state: 'click' },
    { type: 'input.button', button: 'right', state: 'down' },
    { type: 'input.button', button: 'middle', state: 'up' },
    { type: 'input.scroll', dx: 0, dy: 1.25 },
    { type: 'input.text', text: 'hello, שלום' },
    { type: 'input.text', text: 'x'.repeat(MAX_INPUT_TEXT) },
  ])('accepts %o', (msg) => {
    expect(ClientMessage.safeParse(msg).success).toBe(true);
    expect(isInputMessage(msg)).toBe(true);
  });

  it.each([
    ['NaN', { type: 'input.pointer', dx: NaN, dy: 0 }],
    ['Infinity', { type: 'input.pointer', dx: Infinity, dy: 0 }],
    ['string number', { type: 'input.pointer', dx: '5', dy: 0 }],
    ['missing axis', { type: 'input.pointer', dx: 5 }],
    ['absurd delta', { type: 'input.scroll', dx: 0, dy: 1e9 }],
    ['extra field', { type: 'input.pointer', dx: 1, dy: 1, absolute: true }],
    ['unknown button', { type: 'input.button', button: 'side', state: 'click' }],
    ['unknown state', { type: 'input.button', button: 'left', state: 'hold' }],
    ['empty text', { type: 'input.text', text: '' }],
    ['long text', { type: 'input.text', text: 'x'.repeat(MAX_INPUT_TEXT + 1) }],
  ])('rejects %s', (_name, msg) => {
    expect(ClientMessage.safeParse(msg).success).toBe(false);
  });

  it('is client → server only', () => {
    expect(ServerMessage.safeParse({ type: 'input.pointer', dx: 1, dy: 1 }).success).toBe(false);
    expect(isInputMessage({ type: 'invoke' })).toBe(false);
  });
});

describe('trackpad and keyboard tile types', () => {
  it('fill in defaults and bound the settings', () => {
    expect(TrackpadProps.parse({})).toEqual({
      sensitivity: 1,
      acceleration: 1,
      naturalScroll: true,
    });
    expect(TrackpadProps.safeParse({ sensitivity: 10 }).success).toBe(false);
    expect(TrackpadProps.safeParse({ speed: 1 }).success).toBe(false);
    expect(KeyboardProps.parse({})).toEqual({ quickKeys: true, sendEnter: false });
    expect(TILE_TYPES.trackpad.propsSchema).toBe(TrackpadProps);
    expect(TILE_TYPES.keyboard.propsSchema).toBe(KeyboardProps);
  });

  it('are off until switched on (they drive the PC mouse and keyboard)', () => {
    const on = enabledTileTypes({});
    expect(on.has('trackpad')).toBe(false);
    expect(on.has('keyboard')).toBe(false);
    expect(enabledTileTypes({ enabledAddons: ['trackpad', 'keyboard'] })).toEqual(
      new Set(['trackpad', 'keyboard']),
    );
  });
});
