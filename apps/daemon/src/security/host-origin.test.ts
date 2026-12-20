import { describe, expect, it } from 'vitest';
import { isAllowed } from './host-origin.js';

const P = 7420;
const base = { origin: undefined, method: 'GET', isUpgrade: false };

describe('isAllowed', () => {
  it.each(['localhost:7420', '127.0.0.1:7420', 'LOCALHOST:7420'])('allows Host %s', (host) => {
    expect(isAllowed({ ...base, host }, P)).toBe(true);
  });

  it.each([undefined, '', 'evil.com', 'localhost', 'localhost:80', '127.0.0.1', 'evil.com:7420'])(
    'rejects Host %s',
    (host) => {
      expect(isAllowed({ ...base, host }, P)).toBe(false);
    },
  );

  it('ignores Origin on plain GET', () => {
    expect(isAllowed({ ...base, host: 'localhost:7420', origin: 'https://x.com' }, P)).toBe(true);
  });

  it('checks Origin on upgrade and non-GET', () => {
    const host = 'localhost:7420';
    for (const extra of [{ isUpgrade: true }, { method: 'POST' }]) {
      expect(isAllowed({ ...base, ...extra, host }, P)).toBe(true); // absent is fine
      expect(isAllowed({ ...base, ...extra, host, origin: 'http://localhost:7420' }, P)).toBe(true);
      expect(isAllowed({ ...base, ...extra, host, origin: 'http://127.0.0.1:7420' }, P)).toBe(true);
      expect(isAllowed({ ...base, ...extra, host, origin: 'https://example.com' }, P)).toBe(false);
      expect(isAllowed({ ...base, ...extra, host, origin: 'http://localhost:5173' }, P)).toBe(
        false,
      );
      expect(isAllowed({ ...base, ...extra, host, origin: 'null' }, P)).toBe(false);
    }
  });
});
