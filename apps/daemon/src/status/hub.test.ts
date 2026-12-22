import { describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import type { StateKey } from '@controllerdeck/protocol';
import { MAX_KEYS_PER_SOCKET, StatusHub, type StatusProvider } from './hub.js';

function fakeSocket() {
  const sent: Record<string, unknown>[] = [];
  const s = {
    OPEN: 1,
    readyState: 1,
    send: (data: string) => sent.push(JSON.parse(data) as Record<string, unknown>),
  };
  return { socket: s as unknown as WebSocket, sent };
}

function fakeProvider(match: (k: StateKey) => boolean = () => true) {
  const emits = new Map<StateKey, (v: unknown) => void>();
  const p = {
    matches: match,
    start: vi.fn((key: StateKey, emit: (v: unknown) => void) => void emits.set(key, emit)),
    stop: vi.fn((key: StateKey) => void emits.delete(key)),
    emit: (key: StateKey, v: unknown) => emits.get(key)?.(v),
  };
  return p satisfies StatusProvider;
}

function setup(dirs: string[] = []) {
  const provider = fakeProvider();
  const allowed = new Set(dirs);
  const log = { warn: vi.fn() };
  const hub = new StatusHub({ providers: [provider], allowedGitDirs: () => allowed, log });
  return { hub, provider, allowed, log };
}

const sub = (...keys: string[]) => ({ type: 'state.subscribe' as const, keys });
const unsub = (...keys: string[]) => ({ type: 'state.unsubscribe' as const, keys });
const patches = (sent: Record<string, unknown>[]) => sent.filter((m) => m.type === 'state.patch');

describe('StatusHub', () => {
  it('starts a provider once for two sockets and stops it after the last leaves', () => {
    const { hub, provider } = setup();
    const a = fakeSocket();
    const b = fakeSocket();
    hub.subscribe(sub('sys.cpu'), a.socket);
    hub.subscribe(sub('sys.cpu'), b.socket);
    hub.subscribe(sub('sys.cpu'), a.socket); // repeat: no-op
    expect(provider.start).toHaveBeenCalledTimes(1);

    hub.unsubscribe(unsub('sys.cpu'), a.socket);
    expect(provider.stop).not.toHaveBeenCalled();
    hub.unsubscribe(unsub('sys.cpu'), b.socket);
    expect(provider.stop).toHaveBeenCalledTimes(1);
    expect(hub.activeKeys()).toEqual([]);
  });

  it('stops providers when a socket closes', () => {
    const { hub, provider } = setup();
    const a = fakeSocket();
    hub.subscribe(sub('sys.cpu', 'sys.mem'), a.socket);
    hub.drop(a.socket);
    expect(provider.stop.mock.calls.map((c) => c[0]).sort()).toEqual(['sys.cpu', 'sys.mem']);
    expect(hub.activeKeys()).toEqual([]);
  });

  it('sends patches to subscribers and the cached value to late joiners', () => {
    const { hub, provider } = setup();
    const a = fakeSocket();
    hub.subscribe(sub('sys.cpu'), a.socket);
    provider.emit('sys.cpu', { percent: 12 });
    expect(patches(a.sent)).toEqual([
      { type: 'state.patch', key: 'sys.cpu', value: { percent: 12 }, at: expect.any(Number) },
    ]);

    const b = fakeSocket();
    hub.subscribe(sub('sys.cpu'), b.socket);
    expect(patches(b.sent)).toEqual([
      { type: 'state.patch', key: 'sys.cpu', value: { percent: 12 }, at: expect.any(Number) },
    ]);
  });

  it('does not re-send an unchanged value', () => {
    const { hub, provider } = setup();
    const a = fakeSocket();
    hub.subscribe(sub('volume'), a.socket);
    provider.emit('volume', { percent: 40, muted: false });
    provider.emit('volume', { percent: 40, muted: false });
    provider.emit('volume', { percent: 40, muted: true });
    expect(patches(a.sent)).toHaveLength(2);
  });

  it('drops values that do not match the key schema', () => {
    const { hub, provider, log } = setup();
    const a = fakeSocket();
    hub.subscribe(sub('sys.cpu'), a.socket);
    provider.emit('sys.cpu', { percent: 250 });
    provider.emit('sys.cpu', { usedBytes: 1 });
    expect(patches(a.sent)).toEqual([]);
    expect(log.warn).toHaveBeenCalledTimes(2);
  });

  it('ignores emits after stop, and forgets the cache once stopped', () => {
    const { hub, provider } = setup();
    const a = fakeSocket();
    hub.subscribe(sub('sys.cpu'), a.socket);
    const staleEmit = provider.start.mock.calls[0]![1];
    provider.emit('sys.cpu', { percent: 5 });
    hub.unsubscribe(unsub('sys.cpu'), a.socket);
    staleEmit({ percent: 6 });

    hub.subscribe(sub('sys.cpu'), a.socket);
    staleEmit({ percent: 7 }); // the old run's emit must not feed the new one
    expect(patches(a.sent).map((m) => m.value)).toEqual([{ percent: 5 }]);
  });

  it(`caps a socket at ${MAX_KEYS_PER_SOCKET} keys`, () => {
    const dirs = Array.from({ length: 40 }, (_, i) => `/repo${i}`);
    const { hub, provider } = setup(dirs);
    const a = fakeSocket();
    hub.subscribe(sub(...dirs.slice(0, 30).map((d) => `git:${d}`)), a.socket);
    hub.subscribe(sub(...dirs.slice(30).map((d) => `git:${d}`)), a.socket);
    expect(provider.start).toHaveBeenCalledTimes(MAX_KEYS_PER_SOCKET);
    expect(a.sent).toContainEqual(expect.objectContaining({ type: 'error', code: 'state.limit' }));

    // Another socket has its own budget.
    const b = fakeSocket();
    hub.subscribe(sub('sys.cpu'), b.socket);
    expect(b.sent.filter((m) => m.type === 'error')).toEqual([]);
  });

  it('refuses git folders that no status tile names', () => {
    const { hub, provider } = setup(['/home/u/proj']);
    const a = fakeSocket();
    hub.subscribe(sub('git:/etc', 'git:/home/u/proj'), a.socket);
    expect(a.sent).toContainEqual(
      expect.objectContaining({ type: 'error', code: 'state.forbidden' }),
    );
    expect(provider.start.mock.calls.map((c) => c[0])).toEqual(['git:/home/u/proj']);
  });

  it('drops git subscriptions when the config stops naming the folder', () => {
    const { hub, provider, allowed } = setup(['/a', '/b']);
    const s1 = fakeSocket();
    const s2 = fakeSocket();
    hub.subscribe(sub('git:/a', 'git:/b', 'sys.cpu'), s1.socket);
    hub.subscribe(sub('git:/a'), s2.socket);

    allowed.delete('/a');
    hub.revalidate();
    expect(provider.stop.mock.calls.map((c) => c[0])).toEqual(['git:/a']);
    expect(hub.activeKeys().sort()).toEqual(['git:/b', 'sys.cpu']);

    // Re-subscribing is refused now, and the dropped key no longer counts toward the cap.
    hub.subscribe(sub('git:/a'), s2.socket);
    expect(s2.sent).toContainEqual(
      expect.objectContaining({ type: 'error', code: 'state.forbidden' }),
    );
  });

  it('reports a key no provider handles', () => {
    const provider = fakeProvider((k) => k === 'sys.cpu');
    const hub = new StatusHub({
      providers: [provider],
      allowedGitDirs: () => new Set(),
      log: { warn: vi.fn() },
    });
    const a = fakeSocket();
    hub.subscribe(sub('volume'), a.socket);
    expect(a.sent).toContainEqual(
      expect.objectContaining({ type: 'error', code: 'state.unknown' }),
    );
    expect(hub.activeKeys()).toEqual([]);
  });

  it('close() stops everything', () => {
    const { hub, provider } = setup();
    hub.subscribe(sub('sys.cpu'), fakeSocket().socket);
    hub.subscribe(sub('sys.mem'), fakeSocket().socket);
    hub.close();
    expect(provider.stop).toHaveBeenCalledTimes(2);
  });

  it('refresh asks a running provider for a fresh value, and is a no-op otherwise', () => {
    const refresh = vi.fn();
    const provider = { ...fakeProvider(), refresh };
    const hub = new StatusHub({
      providers: [provider],
      allowedGitDirs: () => new Set(),
      log: { warn: vi.fn() },
    });
    hub.refresh('volume');
    expect(refresh).not.toHaveBeenCalled();
    hub.subscribe(sub('volume'), fakeSocket().socket);
    hub.refresh('volume');
    expect(refresh).toHaveBeenCalledWith('volume');
  });
});
