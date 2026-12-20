import { describe, expect, it } from 'vitest';
import { DEFAULT_INVOKE_TIMEOUT_MS, invokeTimeoutMs } from './timeouts';

describe('invokeTimeoutMs', () => {
  it('uses the default for ordinary connectors and tiles without an action', () => {
    expect(invokeTimeoutMs({ connector: 'web.open', params: {} })).toBe(DEFAULT_INVOKE_TIMEOUT_MS);
    expect(invokeTimeoutMs(undefined)).toBe(DEFAULT_INVOKE_TIMEOUT_MS);
  });

  it('waits longer than the daemon for scripts (60s) and the interactive screenshot (120s)', () => {
    expect(invokeTimeoutMs({ connector: 'scripts.run', params: { name: 'x' } })).toBe(65_000);
    expect(invokeTimeoutMs({ connector: 'system.screenshot' })).toBe(130_000);
  });

  it('sums a sequence: default + each step + waits, nested too', () => {
    const action = {
      connector: 'flow.sequence',
      params: {
        steps: [
          { connector: 'scripts.run', params: { name: 'build' } },
          { delayMs: 2000 },
          { connector: 'flow.sequence', params: { steps: [{ connector: 'keys.combo' }] } },
        ],
      },
    };
    expect(invokeTimeoutMs(action)).toBe(5000 + 65_000 + 2000 + (5000 + 5000));
  });
});
