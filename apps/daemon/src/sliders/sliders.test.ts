import { createServer, type Server } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import type { Tile } from '@controllerdeck/protocol';
import type { Runner } from '../exec.js';
import type { Pointer } from '../platform/platform.js';
import { testPlatform, withParts } from '../test/platform.js';
import { createSliderService, ERROR_INTERVAL_MS } from './service.js';
import { absoluteSetters } from './targets.js';
import { DEAD_ZONE, MAX_RATE, ScrollDriver, scrollRate } from './scroll.js';
import { wheelArgs } from '../platform/linux/pointer.js';

// Every command goes to a mock runner: nothing here changes the real volume, brightness,
// media position or scrolls anything.

function fakeSocket() {
  const sent: Record<string, unknown>[] = [];
  const s = {
    OPEN: 1,
    readyState: 1,
    send: (data: string) => sent.push(JSON.parse(data) as Record<string, unknown>),
  };
  return { socket: s as unknown as WebSocket, sent };
}

const slider = (id: string, props: Record<string, unknown>): Tile => ({
  id,
  type: 'slider',
  pos: { x: 0, y: 0, w: 1, h: 2 },
  props: { target: 'volume', orientation: 'vertical', style: 'bar', ...props },
});
const button: Tile = { id: 'b', type: 'button', pos: { x: 1, y: 0, w: 1, h: 1 }, props: {} };

/** A runner whose calls stay pending until the test settles them. */
function deferredRunner() {
  const calls: { file: string; args: readonly string[]; resolve: () => void }[] = [];
  const run = vi.fn(
    (file: string, args: readonly string[]) =>
      new Promise<{ stdout: string; exitCode: number }>((resolve) => {
        calls.push({ file, args, resolve: () => resolve({ stdout: '', exitCode: 0 }) });
      }),
  );
  return { run: run as unknown as Runner, calls };
}

const flush = () => new Promise((r) => setImmediate(r));

type Options = Parameters<typeof createSliderService>[0];

function setup(
  tiles: Tile[],
  opts: Partial<Options> & { run?: Runner; wheel?: Pointer['wheel'] } = {},
) {
  const { run, wheel, ...extra } = opts;
  const base = testPlatform({ run });
  const byId = new Map(tiles.map((t) => [t.id, t]));
  const settings: { enabledAddons?: string[] } = {};
  const refresh = vi.fn();
  const log = { warn: vi.fn() };
  const svc = createSliderService({
    platform: wheel
      ? withParts(base, { pointer: { ok: true, api: { wheel } as Partial<Pointer> as Pointer } })
      : base,
    findTile: (id) => byId.get(id),
    settings: () => settings,
    refresh,
    log,
    ...extra,
  });
  return { svc, settings, refresh, log, byId };
}

const set = (tileId: string, value: number) => ({ type: 'slider.set' as const, tileId, value });

describe('slider setters: argv', () => {
  it('volume: wpctl set-volume capped at 100%, value 1 = 100%', async () => {
    const run = vi.fn(async () => ({ stdout: '', exitCode: 0 }));
    const s = absoluteSetters(testPlatform({ run: run as unknown as Runner }));
    await s.volume(1);
    await s.volume(0.426);
    expect(run.mock.calls.map((c) => (c as unknown[]).slice(0, 2))).toEqual([
      ['wpctl', ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '100%']],
      ['wpctl', ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '43%']],
    ]);
  });

  it('brightness: brightnessctl on the backlight, never below 1%', async () => {
    const run = vi.fn(async () => ({ stdout: '', exitCode: 0 }));
    const s = absoluteSetters(testPlatform({ run: run as unknown as Runner }));
    await s.brightness(0.6);
    await s.brightness(0);
    expect(run.mock.calls.map((c) => (c as unknown[]).slice(0, 2))).toEqual([
      ['brightnessctl', ['-q', '-c', 'backlight', 'set', '60%']],
      ['brightnessctl', ['-q', '-c', 'backlight', 'set', '1%']],
    ]);
  });

  it('brightness: a failing brightnessctl reads as unsupported', async () => {
    const run = vi.fn(async () => {
      throw Object.assign(new Error('exit 1'), { exitCode: 1 });
    });
    await expect(
      absoluteSetters(testPlatform({ run: run as unknown as Runner })).brightness(0.5),
    ).rejects.toThrow('brightness is not supported on this display');
  });

  it('seek: scales by the track length from playerctl metadata', async () => {
    const run = vi.fn(async (_f: string, args: readonly string[]) => ({
      stdout: args[0] === 'metadata' ? '200000000\n' : '',
      exitCode: 0,
    }));
    await absoluteSetters(testPlatform({ run: run as unknown as Runner })).seek(0.25);
    expect(run.mock.calls.map((c) => (c as unknown[]).slice(0, 2))).toEqual([
      ['playerctl', ['metadata', 'mpris:length']],
      ['playerctl', ['position', '50.00']],
    ]);
  });

  it('seek: no length (a stream) or no player is a readable error', async () => {
    const empty = vi.fn(async () => ({ stdout: '\n', exitCode: 0 }));
    await expect(
      absoluteSetters(testPlatform({ run: empty as unknown as Runner })).seek(0.5),
    ).rejects.toThrow('this track has no length to seek in');
    const none = vi.fn(async () => {
      throw Object.assign(new Error('No players found'), { exitCode: 1 });
    });
    await expect(
      absoluteSetters(testPlatform({ run: none as unknown as Runner })).seek(0.5),
    ).rejects.toThrow('nothing is playing');
  });

  it('a missing tool says so', async () => {
    const run = vi.fn(async () => {
      throw Object.assign(new Error('spawn wpctl ENOENT'), { code: 'ENOENT' });
    });
    await expect(
      absoluteSetters(testPlatform({ run: run as unknown as Runner })).volume(0.5),
    ).rejects.toThrow('wpctl is not installed');
  });
});

describe('slider service: tileId resolution', () => {
  it('rejects unknown tiles, non-slider tiles and a switched-off add-on, running nothing', async () => {
    const run = vi.fn(async () => ({ stdout: '', exitCode: 0 }));
    let t = 0;
    const { svc, settings } = setup([slider('s', {}), button], {
      run: run as unknown as Runner,
      now: () => (t += ERROR_INTERVAL_MS),
    });
    const a = fakeSocket();
    svc.set(set('nope', 0.5), a.socket);
    svc.set(set('b', 0.5), a.socket);
    settings.enabledAddons = ['button'];
    svc.set(set('s', 0.5), a.socket);
    await flush();
    expect(run).not.toHaveBeenCalled();
    expect(a.sent).toEqual([
      { type: 'slider.error', tileId: 'nope', error: 'unknown_tile' },
      { type: 'slider.error', tileId: 'b', error: 'not_a_slider' },
      { type: 'slider.error', tileId: 's', error: 'addon_off' },
    ]);
  });

  it('takes the target from the saved tile', async () => {
    const run = vi.fn(async () => ({ stdout: '', exitCode: 0 }));
    const { svc } = setup([slider('br', { target: 'brightness' })], {
      run: run as unknown as Runner,
    });
    svc.set(set('br', 0.3), fakeSocket().socket);
    await flush();
    expect(run).toHaveBeenCalledWith(
      'brightnessctl',
      ['-q', '-c', 'backlight', 'set', '30%'],
      undefined,
    );
  });
});

describe('slider service: coalescing', () => {
  it('latest wins while a set is in flight; a fast drag leaves no backlog', async () => {
    const { run, calls } = deferredRunner();
    const { svc, refresh } = setup([slider('v', {})], { run });
    const a = fakeSocket();
    svc.set(set('v', 0.1), a.socket);
    // A fast drag: many frames arrive while the first wpctl is still running.
    for (let i = 2; i <= 9; i++) svc.set(set('v', i / 10), a.socket);
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args.at(-1)).toBe('10%');

    calls[0]!.resolve();
    await flush();
    // Only the latest waiting value runs next, not 0.2…0.8.
    expect(calls).toHaveLength(2);
    expect(calls[1]!.args.at(-1)).toBe('90%');
    expect(refresh).not.toHaveBeenCalled();

    calls[1]!.resolve();
    await flush();
    expect(calls).toHaveLength(2);
    // Settled: the volume key is read again right away.
    expect(refresh).toHaveBeenCalledWith('volume');
  });

  it('lanes are per tile', async () => {
    const { run, calls } = deferredRunner();
    const { svc } = setup([slider('v', {}), slider('br', { target: 'brightness' })], { run });
    svc.set(set('v', 0.5), fakeSocket().socket);
    svc.set(set('br', 0.5), fakeSocket().socket);
    await flush();
    expect(calls.map((c) => c.file)).toEqual(['wpctl', 'brightnessctl']);
  });

  it('a failed set reports once per second and the lane keeps going', async () => {
    let fail = true;
    const run = vi.fn(async () => {
      if (fail) throw Object.assign(new Error('spawn wpctl ENOENT'), { code: 'ENOENT' });
      return { stdout: '', exitCode: 0 };
    });
    let t = 0;
    const { svc } = setup([slider('v', {})], { run: run as unknown as Runner, now: () => t });
    const a = fakeSocket();
    svc.set(set('v', 0.1), a.socket);
    await flush();
    svc.set(set('v', 0.2), a.socket);
    await flush();
    expect(a.sent).toEqual([
      { type: 'slider.error', tileId: 'v', error: 'wpctl is not installed' },
    ]);
    t += ERROR_INTERVAL_MS;
    svc.set(set('v', 0.3), a.socket);
    await flush();
    expect(a.sent).toHaveLength(2);
    fail = false;
    svc.set(set('v', 0.4), a.socket);
    await flush();
    expect(run).toHaveBeenCalledTimes(4);
  });
});

describe('scroll', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('rate: zero near the centre, signed, fastest at the ends', () => {
    expect(scrollRate(0.5)).toBe(0);
    expect(scrollRate(0.5 + DEAD_ZONE / 4)).toBe(0);
    expect(scrollRate(1)).toBe(MAX_RATE);
    expect(scrollRate(0)).toBe(-MAX_RATE);
    expect(scrollRate(0.8)).toBeGreaterThan(0);
    expect(scrollRate(0.8)).toBeLessThan(scrollRate(0.9));
  });

  it('wheel args: vertical moves y, horizontal moves x', () => {
    expect(wheelArgs('vertical', 3)).toEqual(['mousemove', '--wheel', '-x', '0', '-y', '3']);
    expect(wheelArgs('horizontal', -2)).toEqual(['mousemove', '--wheel', '-x', '-2', '-y', '0']);
  });

  it('scrolls while pulled, stops at the centre (release)', async () => {
    const wheel = vi.fn(async () => {});
    const { svc } = setup([slider('sc', { target: 'scroll' })], {
      wheel,
      now: () => Date.now(),
    });
    const a = fakeSocket();
    svc.set(set('sc', 1), a.socket);
    await vi.advanceTimersByTimeAsync(1000);
    const clicks = wheel.mock.calls.reduce((n, c) => n + (c as unknown as [string, number])[1], 0);
    expect(clicks).toBeGreaterThanOrEqual(MAX_RATE - 2);
    expect(clicks).toBeLessThanOrEqual(MAX_RATE);
    expect(wheel.mock.calls.every((c) => (c as unknown[])[0] === 'vertical')).toBe(true);

    svc.set(set('sc', 0.5), a.socket);
    wheel.mockClear();
    await vi.advanceTimersByTimeAsync(1000);
    expect(wheel).not.toHaveBeenCalled();
  });

  it('pulling down scrolls the other way', async () => {
    const wheel = vi.fn(async () => {});
    const { svc } = setup([slider('sc', { target: 'scroll' })], { wheel, now: () => Date.now() });
    svc.set(set('sc', 0), fakeSocket().socket);
    await vi.advanceTimersByTimeAsync(200);
    expect((wheel.mock.calls[0] as unknown as [string, number])[1]).toBeLessThan(0);
    svc.close();
  });

  it('stops when the socket closes, and when updates stop coming (lost phone)', async () => {
    const wheel = vi.fn(async () => {});
    const { svc } = setup([slider('sc', { target: 'scroll' })], { wheel, now: () => Date.now() });
    const a = fakeSocket();
    svc.set(set('sc', 0.9), a.socket);
    await vi.advanceTimersByTimeAsync(300);
    expect(wheel).toHaveBeenCalled();
    svc.drop(a.socket);
    wheel.mockClear();
    await vi.advanceTimersByTimeAsync(1000);
    expect(wheel).not.toHaveBeenCalled();

    svc.set(set('sc', 0.9), a.socket);
    await vi.advanceTimersByTimeAsync(1600);
    expect(wheel).toHaveBeenCalled();
    wheel.mockClear();
    await vi.advanceTimersByTimeAsync(2000);
    // No keep-alive for over 1.5s: stopped on its own.
    expect(wheel).not.toHaveBeenCalled();
  });

  it('a failing wheel (ydotoold down) stops and reports', async () => {
    const { ConnectorError } = await import('../connectors/define.js');
    const wheel = vi.fn(async () => {
      throw new ConnectorError('ydotoold not running');
    });
    const { svc } = setup([slider('sc', { target: 'scroll' })], { wheel, now: () => Date.now() });
    const a = fakeSocket();
    svc.set(set('sc', 1), a.socket);
    await vi.advanceTimersByTimeAsync(500);
    expect(wheel).toHaveBeenCalledTimes(1);
    expect(a.sent).toEqual([{ type: 'slider.error', tileId: 'sc', error: 'ydotoold not running' }]);
  });

  it('a busy wheel call never piles up: clicks wait for the next step', async () => {
    let release!: () => void;
    const wheel = vi.fn(() => new Promise<void>((r) => (release = r)));
    const d = new ScrollDriver({ wheel, onError: vi.fn(), now: () => Date.now() });
    d.update(1, 'vertical');
    await vi.advanceTimersByTimeAsync(500);
    expect(wheel).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(50);
    expect(wheel).toHaveBeenCalledTimes(2);
    // The clicks held back meanwhile go out together.
    expect((wheel.mock.calls[1] as unknown as [string, number])[1]).toBeGreaterThan(1);
    d.stop();
  });
});

describe('scroll: default wheel goes through ydotool', () => {
  let dir: string;
  let srv: Server;
  const saved = process.env.YDOTOOL_SOCKET;
  beforeEach(async () => {
    // A stand-in ydotoold socket so the health check passes; the runner is a mock.
    dir = await mkdtemp(join(tmpdir(), 'cd-ydo-'));
    process.env.YDOTOOL_SOCKET = join(dir, 'sock');
    srv = createServer();
    await new Promise<void>((r) => srv.listen(process.env.YDOTOOL_SOCKET, r));
  });
  afterEach(async () => {
    await new Promise((r) => srv.close(r));
    await rm(dir, { recursive: true, force: true });
    if (saved === undefined) delete process.env.YDOTOOL_SOCKET;
    else process.env.YDOTOOL_SOCKET = saved;
  });

  it('runs ydotool mousemove --wheel with YDOTOOL_SOCKET', async () => {
    const run = vi.fn(async () => ({ stdout: '', exitCode: 0 }));
    const { svc } = setup([slider('sc', { target: 'scroll', orientation: 'horizontal' })], {
      run: run as unknown as Runner,
      scroll: { stepMs: 10 },
    });
    svc.set(set('sc', 1), fakeSocket().socket);
    for (let i = 0; i < 50 && run.mock.calls.length === 0; i++)
      await new Promise((r) => setTimeout(r, 10));
    svc.close();
    const [file, args, opts] = run.mock.calls[0] as unknown as [string, string[], { env: object }];
    expect(file).toBe('ydotool');
    expect(args.slice(0, 3)).toEqual(['mousemove', '--wheel', '-x']);
    expect(Number(args[3])).toBeGreaterThan(0);
    expect(args.slice(4)).toEqual(['-y', '0']);
    expect(opts.env).toEqual({ YDOTOOL_SOCKET: process.env.YDOTOOL_SOCKET });
  });
});
