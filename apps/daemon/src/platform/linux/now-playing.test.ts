import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FollowProcess } from '../../exec.js';
import { mediaProvider, parsePlayerctlLine, PLAYERCTL_ARGS } from './now-playing.js';

describe('parsePlayerctlLine', () => {
  it('parses a playing track', () => {
    expect(parsePlayerctlLine('Playing\tSong\tArtist\tspotify')).toEqual({
      status: 'playing',
      title: 'Song',
      artist: 'Artist',
      player: 'spotify',
    });
  });

  it('keeps tabs inside the title and handles empty fields', () => {
    expect(parsePlayerctlLine('Paused\tA\tB\t\tfirefox')).toEqual({
      status: 'paused',
      title: 'A\tB',
      artist: '',
      player: 'firefox',
    });
  });

  it('treats empty or junk lines as nothing playing', () => {
    expect(parsePlayerctlLine('')).toBeNull();
    expect(parsePlayerctlLine('No players found')).toBeNull();
    expect(parsePlayerctlLine('Weird\ta\tb\tc')).toBeNull();
  });
});

function fakeFollow() {
  const children: (FollowProcess & { out: PassThrough; exit: (code?: string) => void })[] = [];
  const follow = vi.fn((file: string, args: readonly string[]) => {
    void file;
    void args;
    const out = new PassThrough();
    let exit!: (r: { code?: string }) => void;
    const exited = new Promise<{ code?: string }>((r) => (exit = r));
    const child = {
      stdout: out,
      exited,
      out,
      kill: vi.fn(() => exit({})),
      exit: (code?: string) => exit({ code }),
    };
    children.push(child);
    return child;
  });
  return { follow, children };
}

describe('mediaProvider', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs one playerctl --follow, parses lines, and kills it on stop', async () => {
    const { follow, children } = fakeFollow();
    const p = mediaProvider({ follow });
    const emit = vi.fn();
    p.start('media.nowPlaying', emit);
    expect(follow).toHaveBeenCalledWith('playerctl', PLAYERCTL_ARGS);

    children[0]!.out.write('Playing\tSong\tArt');
    children[0]!.out.write('ist\tspotify\n\n');
    await vi.advanceTimersByTimeAsync(0);
    expect(emit.mock.calls.map((c) => c[0])).toEqual([
      { status: 'playing', title: 'Song', artist: 'Artist', player: 'spotify' },
      null,
    ]);

    p.stop('media.nowPlaying');
    expect(children[0]!.kill).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(follow).toHaveBeenCalledTimes(1);
  });

  it('emits null when no player shows up', async () => {
    const { follow } = fakeFollow();
    const p = mediaProvider({ follow, quietMs: 1000 });
    const emit = vi.fn();
    p.start('media.nowPlaying', emit);
    await vi.advanceTimersByTimeAsync(1000);
    expect(emit).toHaveBeenCalledWith(null);
    p.stop('media.nowPlaying');
  });

  it('logs once and never respawns when playerctl is missing', async () => {
    const { follow, children } = fakeFollow();
    const log = { warn: vi.fn() };
    const p = mediaProvider({ follow, log });
    const emit = vi.fn();
    p.start('media.nowPlaying', emit);
    children[0]!.exit('ENOENT');
    await vi.advanceTimersByTimeAsync(300_000);
    expect(follow).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(null);
    expect(log.warn).toHaveBeenCalledTimes(1);

    // A later subscribe doesn't try again either.
    p.stop('media.nowPlaying');
    p.start('media.nowPlaying', emit);
    expect(follow).toHaveBeenCalledTimes(1);
    p.stop('media.nowPlaying');
  });

  it('respawns with backoff when playerctl exits', async () => {
    const { follow, children } = fakeFollow();
    const p = mediaProvider({ follow, minBackoffMs: 5000 });
    p.start('media.nowPlaying', vi.fn());
    children[0]!.exit();
    await vi.advanceTimersByTimeAsync(4999);
    expect(follow).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(follow).toHaveBeenCalledTimes(2);
    children[1]!.exit();
    await vi.advanceTimersByTimeAsync(5000);
    expect(follow).toHaveBeenCalledTimes(2); // doubled to 10s
    await vi.advanceTimersByTimeAsync(5000);
    expect(follow).toHaveBeenCalledTimes(3);
    p.stop('media.nowPlaying');
  });
});
