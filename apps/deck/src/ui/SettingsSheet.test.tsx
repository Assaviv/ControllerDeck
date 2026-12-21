// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { focusStore } from '../state/focus';
import { SettingsSheet } from './SettingsSheet';

afterEach(cleanup);

const settings = { vibration: true, keepAwake: true, autoSwitch: true, focusPopup: true };
const sheet = (onAddRule?: () => void, update: (p: object) => void = () => {}) => (
  <SettingsSheet
    conn="open"
    profiles={[]}
    settings={settings}
    update={update}
    onClose={() => {}}
    onAddRule={onAddRule}
  />
);

describe('SettingsSheet', () => {
  it('offers "Add rule for this window" only when editing is possible', () => {
    act(() =>
      focusStore.getState().receive({
        type: 'context',
        shellAvailable: true,
        window: { id: '1', wmClass: 'Spotify', appId: null, title: 'Spotify', workspace: 0 },
      }),
    );
    const onAddRule = vi.fn();
    const { rerender } = render(sheet(onAddRule));
    fireEvent.click(screen.getByRole('button', { name: /Add rule for this window/ }));
    expect(onAddRule).toHaveBeenCalledOnce();
    // Offline / pairing: App passes no handler, so no button.
    rerender(sheet());
    expect(screen.queryByRole('button', { name: /Add rule for this window/ })).toBeNull();
    act(() => focusStore.getState().reset());
  });

  it('turns the focus popup off', () => {
    const update = vi.fn();
    render(sheet(undefined, update));
    const box = screen.getByLabelText(/popup when the focused window changes/) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(update).toHaveBeenCalledWith({ focusPopup: false });
  });
});
