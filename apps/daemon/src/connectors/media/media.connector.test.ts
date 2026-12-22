import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock execa so no player, volume or mic is ever touched.
vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: '' }) }));

const { execa } = await import('execa');
const { testContext: createContext } = await import('../../test/platform.js');
const { mediaControl } = await import('./control.connector.js');
const { audioVolume, audioMicMute } = await import('./volume.connector.js');

const ctx = createContext({ log: { info: vi.fn(), warn: vi.fn() } as never });
const argv = () =>
  vi.mocked(execa).mock.calls.map(([file, args]) => [file, ...(args as unknown as string[])]);

beforeEach(() => vi.mocked(execa).mockClear());

describe('media.control', () => {
  it('runs playerctl with the action', async () => {
    await mediaControl.run(mediaControl.params.parse({ action: 'play-pause' }), ctx);
    expect(argv()).toEqual([['playerctl', 'play-pause']]);
  });

  it('targets a player with -p', async () => {
    await mediaControl.run({ action: 'next', player: 'spotify' }, ctx);
    expect(argv()).toEqual([['playerctl', '-p', 'spotify', 'next']]);
  });

  it.each(['-a', '--all-players', 'a b', 'x;y', ''])('rejects player %j', (player) => {
    expect(mediaControl.params.safeParse({ action: 'next', player }).success).toBe(false);
  });

  it('rejects unknown actions', () => {
    expect(mediaControl.params.safeParse({ action: 'shuffle' }).success).toBe(false);
  });

  it('lists players from playerctl -l', async () => {
    vi.mocked(execa).mockResolvedValueOnce({
      exitCode: 0,
      stdout: 'spotify\nfirefox.instance_1_23\nspotify\n\n',
    } as never);
    const items = await mediaControl.options!.player!(ctx);
    expect(argv()).toEqual([['playerctl', '-l']]);
    expect(items).toEqual([
      { value: 'spotify', label: 'spotify' },
      { value: 'firefox.instance_1_23', label: 'firefox.instance_1_23' },
    ]);
  });

  it('reports a missing playerctl', async () => {
    vi.mocked(execa).mockRejectedValueOnce(Object.assign(new Error('spawn'), { code: 'ENOENT' }));
    await expect(mediaControl.run({ action: 'next' }, ctx)).rejects.toMatchObject({
      name: 'ConnectorError',
      message: 'playerctl is not installed',
    });
  });
});

describe('audio.volume', () => {
  const run = (p: unknown) => audioVolume.run(audioVolume.params.parse(p), ctx);

  it('steps up and down with a 100% cap', async () => {
    await run({ mode: 'up' });
    await run({ mode: 'down', step: 10 });
    expect(argv()).toEqual([
      ['wpctl', 'set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '5%+'],
      ['wpctl', 'set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '10%-'],
    ]);
  });

  it('sets an absolute value', async () => {
    await run({ mode: 'set', value: 30 });
    expect(argv()).toEqual([['wpctl', 'set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '30%']]);
  });

  it('toggles mute', async () => {
    await run({ mode: 'mute-toggle' });
    expect(argv()).toEqual([['wpctl', 'set-mute', '@DEFAULT_AUDIO_SINK@', 'toggle']]);
  });

  it.each([
    { mode: 'set', value: 101 },
    { mode: 'set', value: -1 },
    { mode: 'set' },
    { mode: 'up', step: 0 },
    { mode: 'up', step: 21 },
    { mode: 'up', step: 2.5 },
    { mode: 'boost' },
    { mode: 'up', extra: 1 },
  ])('rejects %j', (p) => {
    expect(audioVolume.params.safeParse(p).success).toBe(false);
  });
});

describe('audio.mic-mute', () => {
  it('toggles the default source', async () => {
    await audioMicMute.run({}, ctx);
    expect(argv()).toEqual([['wpctl', 'set-mute', '@DEFAULT_AUDIO_SOURCE@', 'toggle']]);
  });
});
