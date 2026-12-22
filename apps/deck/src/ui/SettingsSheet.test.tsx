// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { focusStore } from '../state/focus';
import { SettingsSheet } from './SettingsSheet';

const preview = vi.hoisted(() => vi.fn());
vi.mock('../device/sound', () => ({ preview }));

afterEach(cleanup);

const settings = {
  vibration: true,
  effectsVolume: 50,
  keepAwake: true,
  autoSwitch: true,
  focusPopup: true,
};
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

  it('Sound effects slider: updates while dragging, previews on release, muted icon at 0', () => {
    const update = vi.fn();
    const { container, rerender } = render(sheet(undefined, update));
    const slider = screen.getByLabelText('Sound effects') as HTMLInputElement;
    expect(slider.value).toBe('50');
    expect(container.querySelector('.lucide-volume-2')).not.toBeNull();
    fireEvent.input(slider, { target: { value: '30' } });
    expect(update).toHaveBeenLastCalledWith({ effectsVolume: 30 });
    expect(preview).not.toHaveBeenCalled();
    rerender(
      <SettingsSheet
        conn="open"
        profiles={[]}
        settings={{ ...settings, effectsVolume: 0 }}
        update={update}
        onClose={() => {}}
      />,
    );
    expect(container.querySelector('.lucide-volume-x')).not.toBeNull();
    slider.value = '80';
    fireEvent(slider, new Event('change', { bubbles: true }));
    expect(preview).toHaveBeenCalledExactlyOnceWith(80);
  });

  it('offers "Devices, backup and status" only when paired and online', () => {
    const onManage = vi.fn();
    const props = {
      conn: 'open' as const,
      profiles: [],
      settings,
      update: () => {},
      onClose: () => {},
    };
    const { rerender } = render(<SettingsSheet {...props} onManage={onManage} />);
    fireEvent.click(screen.getByRole('button', { name: /Devices, backup and status/ }));
    expect(onManage).toHaveBeenCalledOnce();
    rerender(<SettingsSheet {...props} />);
    expect(screen.queryByRole('button', { name: /Devices, backup and status/ })).toBeNull();
  });
});
