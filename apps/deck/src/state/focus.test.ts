import { describe, expect, it, vi } from 'vitest';
import type { Context, WindowInfo } from '@controllerdeck/protocol';
import { createFocusStore, focusMoved, POPUP_MS, shortAppName } from './focus';

const win = (over: Partial<WindowInfo> = {}): WindowInfo => ({
  id: '1',
  wmClass: 'Code',
  appId: 'code.desktop',
  appName: 'Visual Studio Code',
  title: 'main.ts — ControllerDeck',
  workspace: 0,
  ...over,
});
const ctx = (window: WindowInfo | null): Context => ({
  type: 'context',
  shellAvailable: true,
  window,
});

describe('shortAppName', () => {
  it('prefers the .desktop name', () => expect(shortAppName(win())).toBe('Visual Studio Code'));
  it('falls back to a tidy app id, then wmClass', () => {
    expect(shortAppName(win({ appName: null, appId: 'org.gnome.Ptyxis.desktop' }))).toBe('Ptyxis');
    expect(shortAppName(win({ appName: undefined, appId: null, wmClass: 'firefox' }))).toBe(
      'Firefox',
    );
  });
});

describe('focusMoved', () => {
  it('ignores title-only changes in the same window', () => {
    expect(focusMoved(win(), win({ title: 'other.ts' }))).toBe(false);
    expect(focusMoved(win(), win({ id: '2' }))).toBe(true);
    expect(focusMoved(win(), null)).toBe(false);
    expect(focusMoved(null, win())).toBe(true);
  });
});

describe('focus store', () => {
  it('shows the popup on a focus change (not on the first context) and hides it later', () => {
    vi.useFakeTimers();
    const s = createFocusStore();
    s.getState().receive(ctx(win()));
    expect(s.getState().popup).toBeNull();

    s.getState().receive(ctx(win({ title: 'renamed' })));
    expect(s.getState().popup).toBeNull();
    expect(s.getState().ctx?.window?.title).toBe('renamed');

    const ff = win({ id: '9', appId: 'org.mozilla.firefox.desktop', appName: 'Firefox' });
    s.getState().receive(ctx(ff));
    expect(s.getState().popup).toEqual(ff);
    vi.advanceTimersByTime(POPUP_MS);
    expect(s.getState().popup).toBeNull();
    vi.useRealTimers();
  });
});
