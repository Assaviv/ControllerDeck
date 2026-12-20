import { describe, expect, it } from 'vitest';
import type { CatalogEntry } from '@controllerdeck/protocol';
import catalog from '../builder/fixtures/catalog.json';
import { PALETTE, RAINBOW, autoColor, needsDarkText, tileColor, tileSurface } from './colors';

const entries = catalog as CatalogEntry[];

describe('automatic tile colours', () => {
  it('has a colour of its own for every connector in the real catalog (no category fallback)', () => {
    const missing = entries.filter((e) => !autoColor({ connector: e.id, params: {} }));
    expect(missing.map((e) => e.id)).toEqual([]);
  });

  it('tells related buttons apart by params', () => {
    const search = (engine: string) => autoColor({ connector: 'web.search', params: { engine } });
    const engines = ['google', 'github', 'youtube', 'stackoverflow', 'npm', 'mdn'].map(search);
    expect(new Set(engines).size).toBe(6);
    expect(autoColor({ connector: 'web.search', params: {} })).toBe(search('google'));
    expect(autoColor({ connector: 'claude.open', params: {} })).toBe(PALETTE.coral);
    expect(autoColor({ connector: 'flow.sequence', params: {} })).toBe(RAINBOW);
  });

  it('falls back to the category for unknown connectors, neutral without an action', () => {
    expect(autoColor({ connector: 'keys.future', params: {} }, 'Keys')).toBe(PALETTE.violet);
    expect(tileColor({})).toBe('#475569');
  });

  it('an explicit tile.color wins', () => {
    const action = { connector: 'web.open', params: {} };
    expect(tileColor({ action, color: '#123456' })).toBe('#123456');
    expect(tileSurface({ action, color: '#123456' }).base).toBe('#123456');
  });

  it('uses dark text on bright colours (yellow, lime) and white elsewhere', () => {
    expect(needsDarkText(PALETTE.yellow)).toBe(true);
    expect(needsDarkText(PALETTE.lime)).toBe(true);
    expect(needsDarkText(PALETTE.blue)).toBe(false);
    expect(tileSurface({ color: PALETTE.yellow }).text).toMatch(/text-slate-900/);
    expect(tileSurface({ color: PALETTE.violet }).text).toMatch(/text-white/);
    expect(tileSurface({ color: RAINBOW }).style.backgroundImage).toMatch(/linear-gradient/);
  });
});
