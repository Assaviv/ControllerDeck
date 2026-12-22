import { describe, expect, it } from 'vitest';
import { CatalogEntry, unavailableReason } from './catalog.js';

const reasonOf = (id: string) => (id === 'keys.combo' ? 'ydotoold not running' : undefined);
const keys = { connector: 'keys.combo', params: { combo: 'Ctrl+T' } };
const lock = { connector: 'system.lock', params: {} };
const seq = (steps: unknown[], more = {}) => ({
  connector: 'flow.sequence',
  params: { steps, ...more },
});

describe('unavailableReason', () => {
  it('is the reason of the connector itself', () => {
    expect(unavailableReason(keys, reasonOf)).toBe('ydotoold not running');
    expect(unavailableReason(lock, reasonOf)).toBeUndefined();
    expect(unavailableReason({}, reasonOf)).toBeUndefined();
  });

  it('names the first step of a sequence that cannot run', () => {
    expect(unavailableReason(seq([lock, { delayMs: 5 }, keys]), reasonOf)).toBe(
      'step 3: ydotoold not running',
    );
    expect(unavailableReason(seq([lock]), reasonOf)).toBeUndefined();
  });

  it('a sequence that goes on after a failed step can still run', () => {
    expect(unavailableReason(seq([keys, lock], { stopOnError: false }), reasonOf)).toBeUndefined();
  });

  it('takes params that are not filled in yet', () => {
    for (const params of [undefined, null, {}, { steps: 'x' }, { steps: [null, 1] }]) {
      expect(unavailableReason({ connector: 'flow.sequence', params }, reasonOf)).toBeUndefined();
    }
  });
});

it('a catalog entry is fine with and without a reason', () => {
  const entry = {
    id: 'a.b',
    title: 'A',
    category: 'C',
    icon: 'globe',
    description: 'a',
    paramsSchema: {},
    optionFields: [],
  };
  expect(CatalogEntry.parse(entry)).toEqual(entry);
  expect(CatalogEntry.parse({ ...entry, unavailable: 'Off' }).unavailable).toBe('Off');
  expect(CatalogEntry.safeParse({ ...entry, unavailable: '' }).success).toBe(false);
});
