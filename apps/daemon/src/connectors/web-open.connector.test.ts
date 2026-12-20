import { describe, expect, it, vi } from 'vitest';

// Mock execa so no browser ever opens.
vi.mock('execa', () => ({ execa: vi.fn().mockResolvedValue({ exitCode: 0, stdout: '' }) }));

const { execa } = await import('execa');
const { createContext } = await import('./context.js');
const { webOpen } = await import('./web-open.connector.js');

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
});
