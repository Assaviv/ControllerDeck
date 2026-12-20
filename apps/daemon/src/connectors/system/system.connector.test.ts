import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock execa (which also carries every gdbus D-Bus call): nothing locks, notifies,
// screenshots, changes brightness or reads the clipboard.
vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: '' }) }));

const { execa } = await import('execa');
const { createContext } = await import('../context.js');
const { systemLock, systemBrightness, systemNotify } = await import('./system.connector.js');
const { systemScreenshot, fallbackKeys } = await import('./screenshot.connector.js');
const { clipboardToPhone, MAX_CLIPBOARD } = await import('../clipboard/to-phone.connector.js');

const ctx = createContext({ log: { info: vi.fn(), warn: vi.fn() } as never });
const argv = () =>
  vi.mocked(execa).mock.calls.map(([file, args]) => [file, ...(args as unknown as string[])]);
const exitWith = (exitCode: number) =>
  vi.mocked(execa).mockRejectedValueOnce(Object.assign(new Error('exit'), { exitCode }));

beforeEach(() => vi.mocked(execa).mockClear());

describe('system.lock', () => {
  it('runs loginctl lock-session', async () => {
    await systemLock.run({}, ctx);
    expect(argv()).toEqual([['loginctl', 'lock-session']]);
  });
});

describe('system.brightness', () => {
  const run = (p: unknown) => systemBrightness.run(systemBrightness.params.parse(p), ctx);

  it('steps and sets', async () => {
    await run({ mode: 'up' });
    await run({ mode: 'down', value: 5 });
    await run({ mode: 'set', value: 40 });
    expect(argv()).toEqual([
      ['brightnessctl', '-q', 'set', '10%+'],
      ['brightnessctl', '-q', 'set', '5%-'],
      ['brightnessctl', '-q', 'set', '40%'],
    ]);
  });

  it.each([{ mode: 'set' }, { mode: 'set', value: 0 }, { mode: 'up', value: 101 }])(
    'rejects %j',
    (p) => expect(systemBrightness.params.safeParse(p).success).toBe(false),
  );

  it('says when there is no backlight', async () => {
    exitWith(1);
    await expect(run({ mode: 'up' })).rejects.toMatchObject({
      name: 'ConnectorError',
      message: 'brightness is not supported on this display',
    });
  });

  it('says when brightnessctl is missing', async () => {
    vi.mocked(execa).mockRejectedValueOnce(Object.assign(new Error('spawn'), { code: 'ENOENT' }));
    await expect(run({ mode: 'up' })).rejects.toThrow('brightnessctl is not installed');
  });
});

describe('system.notify', () => {
  it('passes title and body after --', async () => {
    await systemNotify.run(systemNotify.params.parse({ title: '-x', body: 'hi' }), ctx);
    expect(argv()).toEqual([['notify-send', '-a', 'ControllerDeck', '--', '-x', 'hi']]);
  });

  it('requires a title', () => {
    expect(systemNotify.params.safeParse({ title: '' }).success).toBe(false);
  });
});

describe('system.screenshot', () => {
  it('uses the GNOME Shell D-Bus API for a full screenshot', async () => {
    vi.mocked(execa).mockResolvedValueOnce({ exitCode: 0, stdout: "(true, '/x.png')" } as never);
    await systemScreenshot.run({ mode: 'screen' }, ctx);
    const [call] = argv();
    expect(call?.slice(0, 9)).toEqual([
      'gdbus',
      'call',
      '--session',
      '--dest',
      'org.gnome.Shell.Screenshot',
      '--object-path',
      '/org/gnome/Shell/Screenshot',
      '--timeout',
      '120',
    ]);
    expect(call?.slice(9, 13)).toEqual([
      '--method',
      'org.gnome.Shell.Screenshot.Screenshot',
      'false',
      'true',
    ]);
    expect(call?.[13]).toMatch(/^ControllerDeck-\d+\.png$/);
  });

  it('opens the interactive tool over D-Bus', async () => {
    vi.mocked(execa).mockResolvedValueOnce({ exitCode: 0, stdout: "(true, 'file:///x')" } as never);
    await systemScreenshot.run(systemScreenshot.params.parse({}), ctx);
    expect(argv()[0]?.at(-1)).toBe('org.gnome.Shell.Screenshot.InteractiveScreenshot');
  });

  it('falls back to the Print key when GNOME denies the call', async () => {
    exitWith(1);
    const press = vi.spyOn(fallbackKeys, 'press').mockResolvedValueOnce();
    await systemScreenshot.run({ mode: 'screen' }, ctx);
    expect(press).toHaveBeenCalledWith('Shift+Print', ctx);
  });
});

describe('clipboard.to-phone', () => {
  it('returns the clipboard text as output', async () => {
    vi.mocked(execa).mockResolvedValueOnce({ exitCode: 0, stdout: 'hello' } as never);
    expect(await clipboardToPhone.run({}, ctx)).toEqual({ output: 'hello' });
    expect(argv()).toEqual([['wl-paste', '--no-newline', '--type', 'text']]);
  });

  it('caps the text at 64 KiB', async () => {
    vi.mocked(execa).mockResolvedValueOnce({ exitCode: 0, stdout: 'a'.repeat(70_000) } as never);
    const r = await clipboardToPhone.run({}, ctx);
    expect(r?.output).toHaveLength(MAX_CLIPBOARD);
  });

  it('says when there is no text', async () => {
    exitWith(1);
    await expect(clipboardToPhone.run({}, ctx)).rejects.toThrow('clipboard has no text');
  });
});
