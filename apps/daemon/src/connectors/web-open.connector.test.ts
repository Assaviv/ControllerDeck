import { describe, expect, it, vi } from 'vitest';

// Mock execa so no browser ever opens.
vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: '' }) }));

// Two installed apps: a browser (handles https) and one that doesn't.
const apps = {
  'app.zen_browser.zen.desktop': { id: 'app.zen_browser.zen.desktop', name: 'Zen', browser: true },
  'org.gnome.TextEditor.desktop': {
    id: 'org.gnome.TextEditor.desktop',
    name: 'Text Editor',
    browser: false,
  },
} as Record<string, { id: string; name: string; browser: boolean }>;
vi.mock('../platform/linux/desktop-entries.js', async (orig) => ({
  ...(await orig<object>()),
  desktopEntries: () => ({ get: (id: string) => apps[id], list: () => Object.values(apps) }),
}));

const { execa } = await import('execa');
const { testContext: createContext } = await import('../test/platform.js');
const { webOpen } = await import('./web-open.connector.js');
const { webSearch } = await import('./web-search.connector.js');
const { browserOptions } = await import('./util/browser.js');

const ctx = createContext({ log: { info: vi.fn(), warn: vi.fn() } as never });

describe('web.open', () => {
  it('spawns gio with an argv array and shell:false', async () => {
    await webOpen.run({ url: 'https://www.google.com' }, ctx);
    expect(execa).toHaveBeenCalledTimes(1);
    const [file, args, options] = vi.mocked(execa).mock.calls[0] as unknown as [
      string,
      string[],
      Record<string, unknown>,
    ];
    expect(file).toBe('gio');
    expect(args).toEqual(['open', 'https://www.google.com']);
    expect(options.shell).toBe(false);
    expect(options.timeout).toBe(10_000);
  });

  it.each(['https://example.com/a?b=c', 'http://localhost:3000/'])('accepts %s', (url) => {
    expect(webOpen.params.safeParse({ url }).success).toBe(true);
  });

  it.each([
    'file:///etc/passwd',
    'javascript:alert(1)',
    'ftp://example.com',
    'data:text/html,hi',
    '-x https://a.b',
    'not a url',
    '',
  ])('rejects %s', (url) => {
    expect(webOpen.params.safeParse({ url }).success).toBe(false);
  });

  it('rejects extra params', () => {
    expect(webOpen.params.safeParse({ url: 'https://a.b', shell: true }).success).toBe(false);
  });

  describe('browser', () => {
    const lastCall = () => vi.mocked(execa).mock.calls.at(-1)!.slice(0, 2);

    it('opens in the picked browser with gtk-launch', async () => {
      const p = webOpen.params.parse({
        url: 'https://example.com',
        browser: 'app.zen_browser.zen.desktop',
      });
      await webOpen.run(p, ctx);
      expect(lastCall()).toEqual([
        'gtk-launch',
        ['app.zen_browser.zen.desktop', 'https://example.com'],
      ]);
    });

    it('web.search too', async () => {
      await webSearch.run(
        { engine: 'google', query: 'zen', browser: 'app.zen_browser.zen.desktop' },
        ctx,
      );
      expect(lastCall()).toEqual([
        'gtk-launch',
        ['app.zen_browser.zen.desktop', 'https://www.google.com/search?q=zen'],
      ]);
    });

    it.each(['org.gnome.TextEditor.desktop', 'missing.desktop', '-x.desktop'])(
      'refuses %s (not an installed browser)',
      async (browser) => {
        vi.mocked(execa).mockClear();
        await expect(webOpen.run({ url: 'https://a.b', browser }, ctx)).rejects.toThrow(
          'Browser not installed on this PC',
        );
        expect(execa).not.toHaveBeenCalled();
      },
    );

    it('lists only browsers as options', async () => {
      expect((await browserOptions(ctx)).map((o) => o.value)).toEqual([
        'app.zen_browser.zen.desktop',
      ]);
    });

    it('fails at run time if the browser was uninstalled', async () => {
      await expect(
        webOpen.run({ url: 'https://a.b', browser: 'gone.desktop' }, ctx),
      ).rejects.toThrow('Browser not installed');
    });
  });
});
