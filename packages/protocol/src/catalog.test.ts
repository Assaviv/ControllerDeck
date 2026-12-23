import { describe, expect, it } from 'vitest';
import { CatalogEntry, unavailableReason } from './catalog.js';

const entryOf = (id: string) => ({
  paramsSchema: { properties: { mode: { default: 'area' } } },
  ...(id === 'keys.combo' ? { unavailable: 'ydotoold not running' } : {}),
  ...(id === 'system.screenshot' ? { unavailableChoices: { mode: { area: 'No slurp' } } } : {}),
});
const keys = { connector: 'keys.combo', params: { combo: 'Ctrl+T' } };
const lock = { connector: 'system.lock', params: {} };
const seq = (steps: unknown[], more = {}) => ({
  connector: 'flow.sequence',
  params: { steps, ...more },
});

describe('unavailableReason', () => {
  it('is the reason of the connector itself', () => {
    expect(unavailableReason(keys, entryOf)).toBe('ydotoold not running');
    expect(unavailableReason(lock, entryOf)).toBeUndefined();
    expect(unavailableReason({}, entryOf)).toBeUndefined();
  });

  it('names the first step of a sequence that cannot run', () => {
    expect(unavailableReason(seq([lock, { delayMs: 5 }, keys]), entryOf)).toBe(
      'step 3: ydotoold not running',
    );
    expect(unavailableReason(seq([lock]), entryOf)).toBeUndefined();
  });

  it('a sequence that goes on after a failed step can still run', () => {
    expect(unavailableReason(seq([keys, lock], { stopOnError: false }), entryOf)).toBeUndefined();
  });

  it('knows a value that cannot run, also as the default and in a sequence', () => {
    const shot = (params?: object) => ({ connector: 'system.screenshot', params });
    expect(unavailableReason(shot({ mode: 'area' }), entryOf)).toBe('No slurp');
    expect(unavailableReason(shot({}), entryOf)).toBe('No slurp');
    expect(unavailableReason(shot(), entryOf)).toBe('No slurp');
    expect(unavailableReason(shot({ mode: 'screen' }), entryOf)).toBeUndefined();
    expect(unavailableReason(shot({ mode: 'toString' }), entryOf)).toBeUndefined();
    expect(unavailableReason(seq([lock, shot()]), entryOf)).toBe('step 2: No slurp');
  });

  it('takes params that are not filled in yet', () => {
    for (const params of [undefined, null, {}, { steps: 'x' }, { steps: [null, 1] }]) {
      expect(unavailableReason({ connector: 'flow.sequence', params }, entryOf)).toBeUndefined();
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
