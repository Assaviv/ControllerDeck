// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { focusStore } from '../state/focus';
import { SettingsSheet } from './SettingsSheet';

const preview = vi.hoisted(() => vi.fn());
vi.mock('../device/sound', () => ({ preview }));
const speech = vi.hoisted(() => ({
  previewVoice: vi.fn(),
  watched: vi.fn(),
  voices: [] as { name: string; voiceURI: string; lang: string }[],
}));
vi.mock('../device/voice', () => ({
  preview: speech.previewVoice,
  englishVoices: () => speech.voices,
  watchVoices: () => {
    speech.watched();
    return () => {};
  },
}));

afterEach(cleanup);

const settings = {
  vibration: true,
  effectsVolume: 50,
  voiceVolume: 70,
  voiceURI: '',
  keepAwake: true,
  autoSwitch: true,
  focusPopup: true,
  connection: 'auto' as const,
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
    expect(container.querySelectorAll('.lucide-volume-x')).toHaveLength(1);
    slider.value = '80';
    fireEvent(slider, new Event('change', { bubbles: true }));
    expect(preview).toHaveBeenCalledExactlyOnceWith(80);
  });

  const voiceSheet = (patch: object, update: (p: object) => void = () => {}) => (
    <SettingsSheet
      conn="open"
      profiles={[]}
      settings={{ ...settings, ...patch }}
      update={update}
      onClose={() => {}}
    />
  );

  it('Voice slider: updates while dragging, speaks the level on release', () => {
    const update = vi.fn();
    render(voiceSheet({}, update));
    const slider = screen.getByLabelText('Voice') as HTMLInputElement;
    expect(slider.value).toBe('70');
    fireEvent.input(slider, { target: { value: '30' } });
    expect(update).toHaveBeenLastCalledWith({ voiceVolume: 30 });
    expect(speech.previewVoice).not.toHaveBeenCalled();
    slider.value = '40';
    fireEvent(slider, new Event('change', { bubbles: true }));
    expect(speech.previewVoice).toHaveBeenCalledExactlyOnceWith('Voice volume 40', 40, undefined);
    speech.previewVoice.mockClear();
  });

  it('voice picker: previews the picked voice; hidden without voices and at volume 0', () => {
    const update = vi.fn();
    const { rerender } = render(voiceSheet({}));
    expect(screen.queryByLabelText('Voice type')).toBeNull();
    speech.voices = [{ name: 'English UK', voiceURI: 'uk', lang: 'en_GB' }];
    rerender(voiceSheet({ voiceURI: 'gone' }, update));
    const picker = screen.getByLabelText('Voice type') as HTMLSelectElement;
    expect(picker.value).toBe('');
    fireEvent.change(picker, { target: { value: 'uk' } });
    expect(update).toHaveBeenCalledWith({ voiceURI: 'uk' });
    expect(speech.previewVoice).toHaveBeenCalledExactlyOnceWith('Voice volume 70', 70, 'uk');
    cleanup();
    speech.watched.mockClear();
    render(voiceSheet({ voiceVolume: 0 }));
    expect(screen.queryByLabelText('Voice type')).toBeNull();
    expect(speech.watched).not.toHaveBeenCalled();
    speech.voices = [];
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
