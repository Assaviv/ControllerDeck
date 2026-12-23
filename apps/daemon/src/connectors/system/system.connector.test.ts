import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Runner } from '../../exec.js';

// Mock execa (which also carries every gdbus D-Bus call): nothing locks, notifies,
// screenshots, changes brightness or reads the clipboard.
vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: '' }) }));
// No real key presses either.
vi.mock('../../platform/linux/ydotool.js', () => {
  const sendCombo = vi.fn().mockResolvedValue(undefined);
  const api = { combo: (c: string) => sendCombo({}, c), type: vi.fn() };
  return { sendCombo, keysPart: () => ({ ok: true, api }) };
});
// The portal would open the screenshot tool on the screen.
vi.mock('../../platform/linux/portal.js', () => ({ interactiveScreenshot: vi.fn() }));

const { execa } = await import('execa');
const { interactiveScreenshot } = await import('../../platform/linux/portal.js');
const { testContext: createContext, testPlatform } = await import('../../test/platform.js');
const { systemLock, systemBrightness, systemNotify } = await import('./system.connector.js');
const { systemScreenshot } = await import('./screenshot.connector.js');
const { clipboardPaste } = await import('../clipboard/paste.connector.js');
const { sendCombo } = await import('../../platform/linux/ydotool.js');
const { clipboardToPhone, MAX_CLIPBOARD } = await import('../clipboard/to-phone.connector.js');

const ctx = createContext({ log: { info: vi.fn(), warn: vi.fn() } as never });
const argv = () =>
  vi.mocked(execa).mock.calls.map(([file, args]) => [file, ...(args as unknown as string[])]);
const exitWith = (exitCode: number) =>
  vi.mocked(execa).mockRejectedValueOnce(Object.assign(new Error('exit'), { exitCode }));

beforeEach(() => {
  vi.mocked(execa).mockClear();
  vi.mocked(sendCombo).mockClear();
});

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
      '10',
    ]);
    expect(call?.slice(9, 13)).toEqual([
      '--method',
      'org.gnome.Shell.Screenshot.Screenshot',
      'false',
      'true',
    ]);
    expect(call?.[13]).toMatch(/^ControllerDeck-\d+\.png$/);
  });

  it('falls back to Shift+Print when GNOME denies the call', async () => {
    exitWith(1);
    await systemScreenshot.run({ mode: 'screen' }, ctx);
    expect(sendCombo).toHaveBeenCalledWith(expect.anything(), 'Shift+Print');
  });

  it('on KDE Spectacle takes a full screenshot, and only a file that is there counts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cd-shot-'));
    const run = vi.fn<Runner>(async (cmd, args) => {
      if (cmd === 'spectacle' && takes) await writeFile(args.at(-1)!, 'png');
      return { stdout: cmd === 'xdg-user-dir' ? `${dir}\n` : '', exitCode: 0 };
    });
    let takes = true;
    const log = { info: vi.fn(), warn: vi.fn() };
    const kde = createContext({
      log: log as never,
      platform: testPlatform({ log, run, desktop: 'kde' }),
    });
    await systemScreenshot.run({ mode: 'screen' }, kde);
    expect(run.mock.lastCall?.slice(0, 2)).toEqual([
      'spectacle',
      ['--background', '--nonotify', '--fullscreen', '--output', expect.stringContaining(dir)],
    ]);
    takes = false;
    await expect(systemScreenshot.run({ mode: 'screen' }, kde)).rejects.toThrow(
      'Spectacle could not take a screenshot',
    );
    run.mockRejectedValue(Object.assign(new Error('x'), { code: 'ENOENT' }));
    vi.stubEnv('HOME', dir); // The folder when the PC doesn't say.
    await expect(systemScreenshot.run({ mode: 'screen' }, kde)).rejects.toThrow(
      'spectacle is not installed',
    );
    vi.unstubAllEnvs();
    expect(sendCombo).not.toHaveBeenCalled();
    await rm(dir, { recursive: true, force: true });
  });

  it('with the tool: succeeds only when a screenshot was taken', async () => {
    const shot = vi.mocked(interactiveScreenshot);
    shot.mockResolvedValueOnce('taken');
    await systemScreenshot.run(systemScreenshot.params.parse({}), ctx);
    shot.mockResolvedValueOnce('cancelled');
    await expect(systemScreenshot.run({ mode: 'interactive' }, ctx)).rejects.toThrow('cancelled');
    expect(sendCombo).not.toHaveBeenCalled();
  });

  it('without the portal: presses Print, and does not claim a screenshot', async () => {
    vi.mocked(interactiveScreenshot).mockResolvedValueOnce('failed');
    await expect(systemScreenshot.run({ mode: 'interactive' }, ctx)).rejects.toThrow('cancelled');
    expect(sendCombo).toHaveBeenLastCalledWith(expect.anything(), 'Print');
  });

  it('a second press while the tool is open opens nothing', async () => {
    let finish!: (r: 'taken') => void;
    vi.mocked(interactiveScreenshot).mockClear();
    vi.mocked(interactiveScreenshot).mockReturnValueOnce(new Promise((r) => (finish = r)));
    const first = systemScreenshot.run({ mode: 'interactive' }, ctx);
    await expect(systemScreenshot.run({ mode: 'interactive' }, ctx)).rejects.toThrow('cancelled');
    finish('taken');
    await first;
    expect(interactiveScreenshot).toHaveBeenCalledTimes(1);
  });

  it('does not press keys when D-Bus worked', async () => {
    vi.mocked(execa).mockResolvedValueOnce({ exitCode: 0, stdout: "(true, '/x.png')" } as never);
    await systemScreenshot.run({ mode: 'screen' }, ctx);
    expect(sendCombo).not.toHaveBeenCalled();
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

describe('clipboard.paste', () => {
  it('copies via wl-copy stdin, then presses Ctrl+V', async () => {
    await clipboardPaste.run(clipboardPaste.params.parse({ text: 'secret snippet' }), ctx);
    const [file, args, opts] = vi.mocked(execa).mock.calls[0] as unknown as [
      string,
      string[],
      Record<string, unknown>,
    ];
    expect([file, args]).toEqual(['wl-copy', []]);
    expect(opts.input).toBe('secret snippet');
    expect(opts.shell).toBe(false);
    // wl-copy forks a background child: its output must not be captured, or the call hangs.
    expect([opts.stdout, opts.stderr]).toEqual(['ignore', 'ignore']);
    expect(sendCombo).toHaveBeenCalledWith(expect.anything(), 'Ctrl+V');
  });

  it('can paste with Ctrl+Shift+V for terminals', async () => {
    await clipboardPaste.run({ text: 'ls', pasteWith: 'Ctrl+Shift+V' }, ctx);
    expect(sendCombo).toHaveBeenCalledWith(expect.anything(), 'Ctrl+Shift+V');
  });

  it('with no text, only presses the paste keys (pastes the current clipboard)', async () => {
    await clipboardPaste.run(clipboardPaste.params.parse({ pasteWith: 'Ctrl+Shift+V' }), ctx);
    expect(execa).not.toHaveBeenCalled();
    expect(sendCombo).toHaveBeenCalledWith(expect.anything(), 'Ctrl+Shift+V');
  });

  it('does not press keys if wl-copy fails', async () => {
    vi.mocked(execa).mockRejectedValueOnce(Object.assign(new Error('spawn'), { code: 'ENOENT' }));
    await expect(clipboardPaste.run({ text: 'x', pasteWith: 'Ctrl+V' }, ctx)).rejects.toThrow(
      'wl-copy is not installed',
    );
    expect(sendCombo).not.toHaveBeenCalled();
  });

  it.each([{ text: '' }, { text: 'x'.repeat(65537) }, { text: 'x', pasteWith: 'Alt+F4' }])(
    'rejects %j',
    (p) => expect(clipboardPaste.params.safeParse(p).success).toBe(false),
  );
});
