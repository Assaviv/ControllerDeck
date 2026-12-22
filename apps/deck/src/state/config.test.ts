import { describe, expect, it, vi } from 'vitest';
import type { Config } from '@controllerdeck/protocol';
import { createConfigStore } from './config';

const base = (rev: number, label = 'Google'): Config => ({
  version: 1,
  rev,
  activeProfileId: 'p',
  profiles: [
    {
      id: 'p',
      name: 'P',
      pages: [
        {
          id: 'main',
          name: 'Main',
          grid: { cols: 4, rows: 6 },
          tiles: [{ id: 't', type: 'button', pos: { x: 0, y: 0, w: 1, h: 1 }, label, props: {} }],
        },
      ],
    },
  ],
  contextRules: [],
  settings: {},
});

function setup() {
  const send = vi.fn().mockReturnValue(true);
  const cache = vi.fn();
  const store = createConfigStore({ send, cache });
  return { store, send, cache, s: () => store.getState() };
}

describe('deck config store', () => {
  it('config.updated while not editing replaces the config and caches it', () => {
    const { s, cache } = setup();
    s().receive({ type: 'config', config: base(1) });
    s().receive({ type: 'config.updated', config: base(2, 'New') });
    expect(s().config?.rev).toBe(2);
    expect(s().config?.profiles[0]!.pages[0]!.tiles[0]!.label).toBe('New');
    expect(s().changedElsewhere).toBe(false);
    expect(s().stale).toBe(false);
    expect(cache).toHaveBeenLastCalledWith(base(2, 'New'));
  });

  it('config.updated while editing keeps the draft and raises the banner flag', () => {
    const { s } = setup();
    s().receive({ type: 'config', config: base(1) });
    s().edit();
    s().setDraft(base(1, 'My edit'));
    s().receive({ type: 'config.updated', config: base(2, 'Elsewhere') });
    expect(s().changedElsewhere).toBe(true);
    expect(s().draft?.profiles[0]!.pages[0]!.tiles[0]!.label).toBe('My edit');
    expect(s().config?.rev).toBe(2);
    s().reload();
    expect(s().draft).toBeNull();
    expect(s().changedElsewhere).toBe(false);
  });

  it('save sends config.put with the draft rev; our own broadcast does not raise the banner', () => {
    const { s, send } = setup();
    s().receive({ type: 'config', config: base(3) });
    s().edit();
    s().setDraft(base(3, 'Edited'));
    expect(s().save()).toBe(true);
    expect(send).toHaveBeenCalledWith({
      type: 'config.put',
      config: base(3, 'Edited'),
      expectedRev: 3,
    });
    // The daemon broadcasts before it answers.
    s().receive({ type: 'config.updated', config: base(4, 'Edited') });
    expect(s().changedElsewhere).toBe(false);
    s().receive({ type: 'config.ok', rev: 4 });
    expect(s().draft).toBeNull();
    expect(s().config?.rev).toBe(4);
  });

  it('config.conflict keeps the draft and raises the banner', () => {
    const { s } = setup();
    s().receive({ type: 'config', config: base(3) });
    s().edit();
    s().save();
    s().receive({ type: 'config.conflict', current: base(5, 'Theirs') });
    expect(s().changedElsewhere).toBe(true);
    expect(s().draft).not.toBeNull();
    expect(s().config?.rev).toBe(5);
    expect(s().savingRev).toBeNull();
  });

  it('config.invalid keeps the draft and exposes the error', () => {
    const { s } = setup();
    s().receive({ type: 'config', config: base(1) });
    s().edit();
    s().save();
    s().receive({ type: 'config.invalid', error: 'tile t: unknown connector' });
    expect(s().draft).not.toBeNull();
    expect(s().saveError).toBe('tile t: unknown connector');
  });

  it('a cached config renders stale until a live one arrives, and never overrides it', () => {
    const { s } = setup();
    s().hydrate(base(1, 'Cached'));
    expect(s().config?.rev).toBe(1);
    expect(s().stale).toBe(true);
    s().receive({ type: 'config', config: base(2) });
    s().hydrate(base(1, 'Cached'));
    expect(s().config?.rev).toBe(2);
    s().disconnected();
    expect(s().stale).toBe(true);
  });

  it('grid edit flow: edit → move a tile → discard restores the saved layout', async () => {
    const { moveTile, replacePage } = await import('../builder/layout');
    const { shownPage } = await import('./nav');
    const currentPage = (c: Parameters<typeof shownPage>[0]) =>
      shownPage(c, { profileId: null, pageByProfile: {} });
    const { s, send } = setup();
    s().receive({ type: 'config', config: base(1) });
    s().edit();
    const page = currentPage(s().draft)!;
    s().setDraft(replacePage(s().draft!, page.id, moveTile(page, 't', { x: 2, y: 3 })!));
    expect(currentPage(s().draft)!.tiles[0]!.pos).toMatchObject({ x: 2, y: 3 });
    expect(currentPage(s().config)!.tiles[0]!.pos).toMatchObject({ x: 0, y: 0 });
    s().discard();
    expect(s().draft).toBeNull();
    expect(currentPage(s().config)!.tiles[0]!.pos).toMatchObject({ x: 0, y: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it('save validates the draft locally and refuses an overlapping layout', () => {
    const { s, send } = setup();
    s().receive({ type: 'config', config: base(1) });
    s().edit();
    const bad = base(1);
    bad.profiles[0]!.pages[0]!.tiles.push({
      id: 'u',
      type: 'button',
      pos: { x: 0, y: 0, w: 1, h: 1 },
      props: {},
    });
    s().setDraft(bad);
    expect(s().save()).toBe(false);
    expect(s().saveError).toMatch(/overlaps/);
    expect(send).not.toHaveBeenCalled();
  });

  it('save while disconnected reports it and keeps the draft', () => {
    const { s, send } = setup();
    s().receive({ type: 'config', config: base(1) });
    s().edit();
    send.mockReturnValue(false);
    expect(s().save()).toBe(false);
    expect(s().saveError).toMatch(/not connected/);
    expect(s().draft).not.toBeNull();
  });
});

describe('quickSave (reorder on the deck)', () => {
  it('shows the change at once and keeps it when the PC accepts', () => {
    const { s, send } = setup();
    s().receive({ type: 'config', config: base(1) });
    expect(s().quickSave(base(1, 'Moved'))).toBe(true);
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'config.put', expectedRev: 1 }),
    );
    expect(s().config?.profiles[0]!.pages[0]!.tiles[0]!.label).toBe('Moved');
    s().receive({ type: 'config.ok', rev: 2 });
    s().receive({ type: 'config.updated', config: base(2, 'Moved') });
    expect(s().config?.rev).toBe(2);
    expect(s().changedElsewhere).toBe(false);
  });

  it('rolls back when the PC refuses, and is off while editing', () => {
    const { s } = setup();
    s().receive({ type: 'config', config: base(1) });
    s().quickSave(base(1, 'Moved'));
    s().receive({ type: 'config.invalid', error: 'nope' });
    expect(s().config?.profiles[0]!.pages[0]!.tiles[0]!.label).toBe('Google');
    expect(s().saveError).toBeNull();
    s().edit();
    expect(s().quickSave(base(1, 'Again'))).toBe(false);
  });

  it('a dropped connection rolls back, except when it is the answer to turning Bluetooth off', () => {
    const { s, cache } = setup();
    s().receive({ type: 'config', config: base(1) });
    s().quickSave(base(1, 'Moved'));
    s().disconnected();
    expect(s().config).toEqual(base(1));
    const on = { ...base(2), settings: { bluetooth: true } };
    s().receive({ type: 'config', config: on });
    const off = { ...on, settings: { bluetooth: false } };
    expect(s().quickSave(off)).toBe(true);
    s().disconnected();
    expect(s()).toMatchObject({ config: off, savingRev: null, saveError: null, stale: true });
    expect(cache).toHaveBeenLastCalledWith(off);
  });

  it('on a conflict shows (and caches) the PC version without the "changed elsewhere" banner', () => {
    const { s, cache } = setup();
    s().receive({ type: 'config', config: base(1) });
    s().quickSave(base(1, 'Moved'));
    s().receive({ type: 'config.conflict', current: base(5, 'Theirs') });
    expect(s().config?.rev).toBe(5);
    expect(cache).toHaveBeenLastCalledWith(base(5, 'Theirs'));
    expect(s().changedElsewhere).toBe(false);
  });
});

describe('replace (import / restore, 03/07)', () => {
  it('puts the whole config with the current rev; ok lands in replaceResult', () => {
    const { s, send } = setup();
    s().receive({ type: 'config', config: base(4) });
    // An imported file carries its own (old) rev: the put uses the PC's.
    expect(s().replace(base(1, 'Imported'))).toBe(true);
    expect(send).toHaveBeenLastCalledWith({
      type: 'config.put',
      config: base(1, 'Imported'),
      expectedRev: 4,
    });
    // Not optimistic: still the PC's config until the broadcast.
    expect(s().config?.profiles[0]!.pages[0]!.tiles[0]!.label).toBe('Google');
    s().receive({ type: 'config.updated', config: base(5, 'Imported') });
    s().receive({ type: 'config.ok', rev: 5 });
    expect(s().replaceResult).toEqual({ ok: true });
    expect(s().config?.rev).toBe(5);
    expect(s().changedElsewhere).toBe(false);
  });

  it('a refusal lands in replaceResult, not in the edit bar error', () => {
    const { s } = setup();
    s().receive({ type: 'config', config: base(4) });
    s().replace(base(1, 'Bad'));
    s().receive({ type: 'config.invalid', error: 'tile t: nope' });
    expect(s().replaceResult).toEqual({ ok: false, error: 'tile t: nope' });
    expect(s().saveError).toBeNull();
    expect(s().savingRev).toBeNull();
  });

  it('a conflict shows the PC version and asks to try again; refused while editing', () => {
    const { s } = setup();
    s().receive({ type: 'config', config: base(4) });
    s().replace(base(1, 'Mine'));
    s().receive({ type: 'config.conflict', current: base(6, 'Theirs') });
    expect(s().replaceResult).toMatchObject({ ok: false });
    expect(s().config?.rev).toBe(6);
    s().edit();
    expect(s().replace(base(1, 'Again'))).toBe(false);
  });
});
