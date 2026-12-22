import { describe, expect, it, vi } from 'vitest';

// Mock execa so no browser ever opens.
vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: '' }) }));

const { execa } = await import('execa');
const { testContext: createContext } = await import('../test/platform.js');
const { ConnectorError } = await import('./define.js');
const { webSearch, searchUrl, SEARCH_ENGINES } = await import('./web-search.connector.js');

const log = { info: vi.fn(), warn: vi.fn() } as never;
const opened = () => vi.mocked(execa).mock.calls.map((c) => (c[1] as string[])[1]);

describe('searchUrl', () => {
  it.each([
    ['a & b', 'https://www.google.com/search?q=a%20%26%20b'],
    ['c# tips', 'https://www.google.com/search?q=c%23%20tips'],
    ['fastify websocket', 'https://www.google.com/search?q=fastify%20websocket'],
    [
      'שלום עולם',
      'https://www.google.com/search?q=%D7%A9%D7%9C%D7%95%D7%9D%20%D7%A2%D7%95%D7%9C%D7%9D',
    ],
    ['a=1?b/c+d', 'https://www.google.com/search?q=a%3D1%3Fb%2Fc%2Bd'],
  ])('encodes %j', (q, url) => {
    expect(searchUrl('google', q)).toBe(url);
    // Round-trips: the engine sees exactly what was typed.
    expect(new URL(url).searchParams.get('q')).toBe(q);
  });

  it.each([
    ['google', 'https://www.google.com/search?q=x%26y'],
    ['github', 'https://github.com/search?q=x%26y&type=repositories'],
    ['stackoverflow', 'https://stackoverflow.com/search?q=x%26y'],
    ['youtube', 'https://www.youtube.com/results?search_query=x%26y'],
    ['mdn', 'https://developer.mozilla.org/en-US/search?q=x%26y'],
    ['npm', 'https://www.npmjs.com/search?q=x%26y'],
  ] as const)('%s template', (engine, url) => {
    expect(searchUrl(engine, 'x&y')).toBe(url);
  });

  it('every engine is https and has one {q}', () => {
    for (const t of Object.values(SEARCH_ENGINES)) {
      expect(t.startsWith('https://')).toBe(true);
      expect(t.split('{q}')).toHaveLength(2);
    }
  });
});

describe('web.search', () => {
  it('opens the URL for a configured query without prompting', async () => {
    vi.mocked(execa).mockClear();
    const promptOnPhone = vi.fn();
    const ctx = createContext({ log, promptOnPhone });
    await webSearch.run(webSearch.params.parse({ engine: 'npm', query: ' zod ' }), ctx);
    expect(promptOnPhone).not.toHaveBeenCalled();
    expect(execa).toHaveBeenCalledWith(
      'gio',
      ['open', 'https://www.npmjs.com/search?q=zod'],
      expect.objectContaining({ shell: false }),
    );
  });

  it('prompts on the phone when there is no query', async () => {
    vi.mocked(execa).mockClear();
    const promptOnPhone = vi.fn().mockResolvedValue('fastify websocket');
    const ctx = createContext({ log, promptOnPhone });
    await webSearch.run(webSearch.params.parse({ engine: 'google' }), ctx);
    expect(promptOnPhone).toHaveBeenCalledWith('Search Google', { placeholder: 'Search…' });
    expect(opened()).toEqual(['https://www.google.com/search?q=fastify%20websocket']);
  });

  it('a cancelled prompt opens nothing and propagates "cancelled"', async () => {
    vi.mocked(execa).mockClear();
    const promptOnPhone = vi.fn().mockRejectedValue(new ConnectorError('cancelled'));
    const ctx = createContext({ log, promptOnPhone });
    await expect(webSearch.run(webSearch.params.parse({}), ctx)).rejects.toThrow('cancelled');
    expect(execa).not.toHaveBeenCalled();
  });

  it('an empty answer counts as cancelled', async () => {
    vi.mocked(execa).mockClear();
    const ctx = createContext({ log, promptOnPhone: vi.fn().mockResolvedValue('   ') });
    await expect(webSearch.run(webSearch.params.parse({}), ctx)).rejects.toThrow('cancelled');
    expect(execa).not.toHaveBeenCalled();
  });

  it('defaults to google; rejects unknown engines and extra params', () => {
    expect(webSearch.params.parse({})).toEqual({ engine: 'google' });
    expect(webSearch.params.safeParse({ engine: 'bing' }).success).toBe(false);
    expect(webSearch.params.safeParse({ engine: 'google', url: 'x' }).success).toBe(false);
    expect(webSearch.params.safeParse({ query: 'x'.repeat(2001) }).success).toBe(false);
  });
});
