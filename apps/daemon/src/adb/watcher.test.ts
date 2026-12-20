import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { AdbWatcher, type TrackProcess } from './watcher.js';

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const frame = (p: string) => Buffer.byteLength(p).toString(16).padStart(4, '0') + p;

function fakeTrack() {
  let exit!: () => void;
  const stdout = new PassThrough();
  const proc: TrackProcess = {
    stdout,
    exited: new Promise<void>((r) => (exit = r)),
    kill: () => exit(),
  };
  return { proc, stdout, exit: () => exit() };
}

describe('AdbWatcher', () => {
  it('reverses authorized devices only, with argv and no shell', async () => {
    const run = vi.fn().mockResolvedValue({});
    const w = new AdbWatcher({ port: 7420, log, run, spawnTrack: () => fakeTrack().proc });
    await w.applySnapshot([
      { serial: 'AAA', state: 'device', attrs: { model: 'Pixel' } },
      { serial: 'BBB', state: 'unauthorized', attrs: {} },
    ]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith('adb', ['-s', 'AAA', 'reverse', 'tcp:7420', 'tcp:7420']);
    expect(w.adbState).toEqual([
      { serial: 'AAA', state: 'device', model: 'Pixel', reverse: true },
      { serial: 'BBB', state: 'unauthorized', model: undefined, reverse: false },
    ]);

    // Same snapshot again: no duplicate reverse.
    await w.applySnapshot([{ serial: 'AAA', state: 'device', attrs: {} }]);
    expect(run).toHaveBeenCalledTimes(1);

    // Unplug then replug: reverse is applied again.
    await w.applySnapshot([]);
    expect(w.adbState).toEqual([]);
    await w.applySnapshot([{ serial: 'AAA', state: 'device', attrs: {} }]);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('ignores serials that could be read as options', async () => {
    const run = vi.fn().mockResolvedValue({});
    const w = new AdbWatcher({ port: 7420, log, run });
    await w.applySnapshot([{ serial: '-H', state: 'device', attrs: {} }]);
    expect(run).not.toHaveBeenCalled();
  });

  it('restarts track-devices with backoff after it exits, and removes reverses on stop', async () => {
    vi.useFakeTimers();
    const run = vi.fn().mockResolvedValue({});
    const tracks: ReturnType<typeof fakeTrack>[] = [];
    const w = new AdbWatcher({
      port: 7420,
      log,
      run,
      minBackoffMs: 1000,
      spawnTrack: () => {
        const t = fakeTrack();
        tracks.push(t);
        return t.proc;
      },
    });
    w.start();
    tracks[0]!.stdout.write(frame('AAA\tdevice\n'));
    await vi.waitFor(() => expect(w.adbState[0]?.reverse).toBe(true));

    tracks[0]!.exit();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(999);
    expect(tracks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(tracks).toHaveLength(2);

    tracks[1]!.stdout.write(frame('AAA\tdevice\n'));
    await vi.waitFor(() => expect(w.adbState[0]?.reverse).toBe(true));
    await w.stop();
    expect(run).toHaveBeenLastCalledWith('adb', ['-s', 'AAA', 'reverse', '--remove', 'tcp:7420']);
    vi.useRealTimers();
  });
});
