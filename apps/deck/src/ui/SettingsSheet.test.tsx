// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { focusStore } from '../state/focus';
import { connectionStore } from '../net/connection';
import { FakePort, fakeSerial, removeSerial } from '../net/serial.fixture';
import { socket } from '../net/socket';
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
  alertDone: true,
  alertNeedsInput: true,
  alertLimit: true,
  alertSubagent: true,
  alertError: true,
  sayTitles: true,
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

  it('Claude alerts: a switch for each kind', () => {
    const update = vi.fn();
    render(sheet(undefined, update));
    const section = within(screen.getByRole('region', { name: 'Claude alerts' }));
    const boxes = section.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.every((b) => b.checked)).toBe(true);
    boxes.forEach((b) => fireEvent.click(b));
    expect(update.mock.calls.map(([patch]) => patch as object)).toEqual([
      { alertDone: false },
      { alertNeedsInput: false },
      { alertError: false },
      { alertSubagent: false },
      { alertLimit: false },
    ]);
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

  it('"Say session titles" is there while the voice is on', () => {
    const update = vi.fn();
    const props = { conn: 'open' as const, profiles: [], update, onClose: () => {} };
    const { rerender } = render(<SettingsSheet {...props} settings={settings} />);
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Say session titles' });
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(update).toHaveBeenCalledWith({ sayTitles: false });
    rerender(<SettingsSheet {...props} settings={{ ...settings, voiceVolume: 0 }} />);
    expect(screen.queryByRole('checkbox', { name: 'Say session titles' })).toBeNull();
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

describe('Connection (06/04)', () => {
  const agent = vi.spyOn(navigator, 'userAgent', 'get');
  const onSetup = vi.fn();
  const update = vi.fn();
  const show = (patch: object = {}, conn: 'open' | 'closed' = 'open', allowed?: boolean) =>
    render(
      <SettingsSheet
        conn={conn}
        profiles={[]}
        settings={{ ...settings, ...patch }}
        update={update}
        onClose={() => {}}
        bluetoothAllowed={allowed}
        onBluetoothSetup={onSetup}
      />,
    );
  beforeEach(() => {
    agent.mockReturnValue('Mozilla/5.0 (Linux; Android 13) Chrome/159 Mobile Safari/537.36');
    onSetup.mockClear();
    update.mockClear();
    localStorage.clear();
    connectionStore.setState({ ...connectionStore.getInitialState(), active: 'usb' }, true);
  });
  afterEach(removeSerial);

  it('nothing chosen yet: offers the setup, and so does tapping Bluetooth', async () => {
    fakeSerial([]);
    show();
    expect(screen.getByTestId('connection-in-use').textContent).toBe('Connected by cable');
    expect(screen.getByRole('status').textContent).toBe('Connected');
    fireEvent.click(screen.getByRole('button', { name: 'Set up Bluetooth' }));
    expect(onSetup).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('radio', { name: 'Bluetooth' }));
    await vi.waitFor(() => expect(onSetup).toHaveBeenCalledTimes(2));
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: 'Cable' }));
    expect(update).toHaveBeenCalledWith({ connection: 'usb' });
  });

  it('set to the cable, a PC chosen earlier is still found', async () => {
    fakeSerial([new FakePort()]);
    show({ connection: 'usb' });
    fireEvent.click(screen.getByRole('radio', { name: 'Bluetooth' }));
    await vi.waitFor(() => expect(update).toHaveBeenCalledWith({ connection: 'bluetooth' }));
    expect(onSetup).not.toHaveBeenCalled();
  });

  it('with a PC: names the connection, chooses again, and says what to do when it is gone', () => {
    fakeSerial([new FakePort()]);
    connectionStore.setState({ granted: true, active: 'bluetooth' });
    const choose = vi.spyOn(socket, 'choose').mockResolvedValue(false);
    show();
    expect(screen.getByTestId('connection-in-use').textContent).toBe('Connected by Bluetooth');
    expect(screen.getByRole('status').textContent).toBe('Connected by Bluetooth');
    fireEvent.click(screen.getByRole('button', { name: 'Choose again' }));
    expect(choose).toHaveBeenCalledOnce();
    choose.mockRestore();
    cleanup();
    connectionStore.setState({ active: null });
    show({}, 'closed');
    expect(screen.getByRole('status').textContent).toBe(
      'Plug in the cable, or connect by Bluetooth',
    );
    expect(screen.getByText(/check that it is on/)).toBeTruthy();
    const retry = vi.spyOn(socket as unknown as { connect(): void }, 'connect');
    retry.mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(retry).toHaveBeenCalledOnce();
    retry.mockRestore();
    cleanup();
    show({}, 'closed', false);
    expect(screen.getByText(/turned off in ControllerDeck/)).toBeTruthy();
  });

  it('set to the cable: "Plug in the cable", without a Connect button', () => {
    connectionStore.setState({ mode: 'usb', granted: true, active: null });
    show({ connection: 'usb' }, 'closed');
    expect(screen.getByRole('status').textContent).toBe('Plug in the cable');
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
  });

  it('explains a browser without Bluetooth, and is not shown on the PC', () => {
    show();
    expect(screen.getByText(/needs Chrome 138/)).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Bluetooth' })).toBeNull();
    cleanup();
    fakeSerial([]);
    agent.mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) Chrome/159 Safari/537.36');
    show();
    expect(screen.queryByTestId('connection-in-use')).toBeNull();
  });
});
