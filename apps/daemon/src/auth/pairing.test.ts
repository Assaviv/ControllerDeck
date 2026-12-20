import * as crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

vi.mock('node:crypto', async (importOriginal) => {
  const orig = await importOriginal<typeof import('node:crypto')>();
  return { ...orig, timingSafeEqual: vi.fn(orig.timingSafeEqual) };
});

const { PairingManager } = await import('./pairing.js');

function setup() {
  let now = 1_000_000;
  const codes: string[] = [];
  const pm = new PairingManager({
    notify: async (c) => {
      codes.push(c);
    },
    now: () => now,
  });
  return { pm, codes, advance: (ms: number) => (now += ms) };
}

const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('PairingManager', () => {
  it('accepts the notified 6-digit code once, compared with timingSafeEqual', async () => {
    const { pm, codes } = setup();
    const owner = {};
    expect(await pm.request('Pixel', owner)).toEqual({ ok: true });
    expect(codes[0]).toMatch(/^\d{6}$/);
    vi.mocked(crypto.timingSafeEqual).mockClear();
    expect(pm.confirm(codes[0]!, owner)).toEqual({ ok: true, deviceName: 'Pixel' });
    expect(crypto.timingSafeEqual).toHaveBeenCalled();
    expect(pm.confirm(codes[0]!, owner)).toMatchObject({ ok: false, error: 'pair_none' });
  });

  it('cancels after 5 wrong attempts', async () => {
    const { pm, codes } = setup();
    const owner = {};
    await pm.request('Pixel', owner);
    const code = codes[0]!;
    for (let i = 1; i <= 4; i++) {
      expect(pm.confirm(wrong(code), owner)).toEqual({
        ok: false,
        error: 'pair_wrong_code',
        attemptsLeft: 5 - i,
      });
    }
    expect(pm.confirm(wrong(code), owner)).toMatchObject({ ok: false, error: 'pair_cancelled' });
    expect(pm.confirm(code, owner)).toMatchObject({ ok: false, error: 'pair_none' });
  });

  it('rejects an expired code (120s)', async () => {
    const { pm, codes, advance } = setup();
    const owner = {};
    await pm.request('Pixel', owner);
    advance(119_999);
    expect(pm.confirm(wrong(codes[0]!), owner)).toMatchObject({ error: 'pair_wrong_code' });
    advance(1);
    expect(pm.confirm(codes[0]!, owner)).toMatchObject({ ok: false, error: 'pair_expired' });
  });

  it('allows only one pending pairing, bound to the requesting socket', async () => {
    const { pm, codes, advance } = setup();
    const a = {};
    const b = {};
    await pm.request('A', a);
    expect(await pm.request('B', b)).toEqual({ ok: false, error: 'pair_busy' });
    expect(pm.confirm(codes[0]!, b)).toMatchObject({ ok: false, error: 'pair_none' });
    // Once expired, someone else may start.
    advance(120_000);
    expect(await pm.request('B', b)).toEqual({ ok: true });
  });

  it('reports a notification failure and clears the pending pairing', async () => {
    const pm = new PairingManager({ notify: () => Promise.reject(new Error('no dbus')) });
    const owner = {};
    expect(await pm.request('Pixel', owner)).toEqual({ ok: false, error: 'notify_failed' });
    expect(await pm.request('Other', {})).toEqual({ ok: false, error: 'notify_failed' });
  });
});
