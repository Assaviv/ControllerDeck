import { describe, expect, it, vi } from 'vitest';
import { ContextStore } from './store.js';

const win = (over: Partial<Record<string, unknown>> = {}) => ({
  id: '1',
  wmClass: 'org.gnome.Ptyxis',
  appId: 'org.gnome.Ptyxis.desktop',
  title: '~/code',
  workspace: 0,
  ...over,
});

describe('ContextStore', () => {
  it('starts unavailable with no window', () => {
    expect(new ContextStore().message()).toEqual({
      type: 'context',
      shellAvailable: false,
      window: null,
    });
  });

  it('emits only when availability or wmClass/appId/title change', () => {
    const s = new ContextStore();
    const change = vi.fn();
    s.on('change', change);

    s.update(true, win());
    expect(change).toHaveBeenCalledTimes(1);

    // Same app/title, different id/workspace: stored, not broadcast.
    s.update(true, win({ id: '2', workspace: 1 }));
    expect(change).toHaveBeenCalledTimes(1);
    expect(s.message().window).toMatchObject({ id: '2', workspace: 1 });

    s.update(true, win({ id: '2', workspace: 1, title: 'vim' }));
    s.update(true, win({ wmClass: 'code' }));
    s.update(true, win({ wmClass: 'code', appId: 'code.desktop' }));
    expect(change).toHaveBeenCalledTimes(4);

    // No focus, then no focus again.
    s.update(true, null);
    s.update(true, null);
    expect(change).toHaveBeenCalledTimes(5);
    expect(change).toHaveBeenLastCalledWith({ type: 'context', shellAvailable: true, window: null });

    // Shell lost: window is dropped.
    s.update(false, win());
    expect(change).toHaveBeenCalledTimes(6);
    expect(s.message()).toEqual({ type: 'context', shellAvailable: false, window: null });
    s.update(false, null);
    expect(change).toHaveBeenCalledTimes(6);
  });
});

describe('ContextStore appName', () => {
  it('fills window.appName from the resolver', () => {
    const s = new ContextStore(() => 'Terminal');
    s.update(true, win());
    expect(s.message().window?.appName).toBe('Terminal');
  });
});
