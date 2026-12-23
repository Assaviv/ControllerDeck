import { useSyncExternalStore } from 'react';
import { MonitorSmartphone, Pencil, Puzzle, Volume2, VolumeX, Wand2 } from 'lucide-react';
import * as announce from '../device/announce';
import type { Settings } from '../device/settings';
import * as sound from '../device/sound';
import { englishVoices, watchVoices } from '../device/voice';
import type { ConnState } from '../net/socket';
import { AnswerSetting } from './AnswerSetting';
import { ClaudeAlertsSection } from './ClaudeAlertsSection';
import { ConnectionBadge } from './ConnectionBadge';
import { ConnectionSection } from './ConnectionSection';
import { NoFocusReason } from './NoFocusReason';
import { isPcBrowser } from './PairingScreen';
import { shortAppName, useFocus } from '../state/focus';
import { appKeyOf } from '../state/rules';

/**
 * The PC's focused window in full (the status cell only shows the app name), with "Add rule
 * for this window" when `onAddRule` is given (only while editing is possible).
 */
function FocusedWindow(props: { onAddRule?: () => void }) {
  const ctx = useFocus((s) => s.ctx);
  if (!ctx) return null;
  const w = ctx.window;
  if (!ctx.shellAvailable)
    return (
      <p className="text-sm text-slate-500">
        <NoFocusReason />
      </p>
    );
  if (!w) return <p className="text-sm text-slate-500">No focused window</p>;
  return (
    <div className="text-sm" data-testid="focused-window">
      <div className="font-semibold">{shortAppName(w)}</div>
      <div className="break-words text-slate-400">{w.title}</div>
      <div className="text-xs text-slate-500">
        {[w.appId, w.wmClass].filter(Boolean).join(' · ')}
      </div>
      {props.onAddRule && appKeyOf(w) && (
        <button
          className="mt-2 flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-2"
          onClick={props.onAddRule}
        >
          <Wand2 className="h-4 w-4" /> Add rule for this window
        </button>
      )}
    </div>
  );
}

function Toggle(props: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between py-3">
      <span>{props.label}</span>
      <input
        type="checkbox"
        className="h-6 w-6 accent-sky-500"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />
    </label>
  );
}

/** The native `change` fires once, on release (React's `onChange` is every step of the drag). */
const onRelease = (preview: (v: number) => void) => (el: HTMLInputElement | null) => {
  if (!el) return;
  const release = () => preview(Number(el.value));
  el.addEventListener('change', release);
  return () => el.removeEventListener('change', release);
};

function VolumeSlider(props: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  /** Plays the new level, on release. */
  preview: (v: number) => void;
}) {
  const Icon = props.value === 0 ? VolumeX : Volume2;
  return (
    <label className="flex items-center gap-3 py-3">
      <span>{props.label}</span>
      <Icon className="ml-auto h-5 w-5 shrink-0 text-slate-400" aria-hidden />
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        aria-label={props.label}
        className="h-6 w-40 accent-sky-500"
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        ref={onRelease(props.preview)}
      />
    </label>
  );
}

/** The phone's English voices; nothing when it has none. Only rendered at a voice volume above 0. */
function VoicePicker(props: { value: string; onChange: (uri: string) => void }) {
  const voices = useSyncExternalStore(watchVoices, englishVoices);
  if (voices.length === 0) return null;
  return (
    <label className="flex items-center justify-between gap-3 py-3">
      <span className="shrink-0">Voice type</span>
      <select
        className="min-w-0 rounded-lg bg-slate-800 px-3 py-2"
        // A voice the phone no longer has: the default speaks, so show that.
        value={voices.some((v) => v.voiceURI === props.value) ? props.value : ''}
        onChange={(e) => props.onChange(e.target.value)}
      >
        <option value="">Default</option>
        {voices.map((v, i) => (
          <option key={i} value={v.voiceURI}>
            {v.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SettingsSheet(props: {
  conn: ConnState;
  profiles: { id: string; name: string }[];
  activeProfileId?: string;
  /** Switches profile; undefined while offline. */
  onProfile?: (id: string) => void;
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  onClose: () => void;
  /** Enters edit mode; undefined while editing is not possible (offline, pairing). */
  onEdit?: () => void;
  /**
   * Enters edit mode with a new rule for the focused window and opens the Rules sheet;
   * undefined while editing is not possible (the button is hidden then).
   */
  onAddRule?: () => void;
  /** Opens Settings → Add-ons (tile types on/off). */
  onAddons?: () => void;
  /** Opens devices, backup and PC status (03/07); undefined while not paired / offline. */
  onManage?: () => void;
  /** "Allow Bluetooth connections" on the PC, as last seen. */
  bluetoothAllowed?: boolean;
  /** Opens the Bluetooth setup guide. Not on the PC itself: it has no use for Bluetooth. */
  onBluetoothSetup?: () => void;
}) {
  const { settings, update } = props;
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  };
  return (
    <div
      className="fixed inset-0 z-10 flex items-end bg-black/50 land:items-center land:justify-center"
      onClick={props.onClose}
    >
      <div
        className="max-h-[90dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-slate-900 p-5 pb-8 land:max-w-lg land:rounded-2xl land:pb-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold">Settings</h2>
          <ConnectionBadge state={props.conn} />
        </div>
        <FocusedWindow onAddRule={props.onAddRule} />
        {props.profiles.length > 1 && (
          <div className="mt-3">
            <h3 className="mb-2 text-sm text-slate-400">Profile</h3>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Profile">
              {props.profiles.map((p) => (
                <button
                  key={p.id}
                  role="radio"
                  aria-checked={p.id === props.activeProfileId}
                  disabled={!props.onProfile}
                  onClick={() => props.onProfile?.(p.id)}
                  className={`rounded-xl px-4 py-2 disabled:opacity-40 ${
                    p.id === props.activeProfileId ? 'bg-sky-600 font-medium' : 'bg-slate-800'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        )}
        {props.onBluetoothSetup && !isPcBrowser() && (
          <ConnectionSection
            conn={props.conn}
            mode={settings.connection}
            onMode={(connection) => update({ connection })}
            allowed={props.bluetoothAllowed}
            onSetup={props.onBluetoothSetup}
          />
        )}
        <Toggle
          label="Vibration"
          checked={settings.vibration}
          onChange={(v) => update({ vibration: v })}
        />
        <VolumeSlider
          label="Sound effects"
          value={settings.effectsVolume}
          onChange={(v) => update({ effectsVolume: v })}
          preview={(v) => sound.preview(v)}
        />
        <VolumeSlider
          label="Voice"
          value={settings.voiceVolume}
          onChange={(v) => update({ voiceVolume: v })}
          preview={(v) => announce.preview(v)}
        />
        {settings.voiceVolume > 0 && (
          <>
            <VoicePicker
              value={settings.voiceURI}
              onChange={(uri) => {
                update({ voiceURI: uri });
                announce.preview(settings.voiceVolume, uri);
              }}
            />
            {/* Claude writes them from the conversation, and others in the room can hear them. */}
            <Toggle
              label="Say session titles"
              checked={settings.sayTitles}
              onChange={(v) => update({ sayTitles: v })}
            />
          </>
        )}
        <ClaudeAlertsSection settings={settings} update={update} />
        <Toggle
          label="Keep screen awake"
          checked={settings.keepAwake}
          onChange={(v) => update({ keepAwake: v })}
        />
        <Toggle
          label="Auto-switch pages for the focused app"
          checked={settings.autoSwitch}
          onChange={(v) => update({ autoSwitch: v })}
        />
        <Toggle
          label="Show a popup when the focused window changes"
          checked={settings.focusPopup}
          onChange={(v) => update({ focusPopup: v })}
        />
        {props.onManage && <AnswerSetting />}
        <button className="mt-2 w-full rounded-xl bg-slate-800 py-3" onClick={toggleFullscreen}>
          Toggle full screen
        </button>
        {props.onAddons && (
          <button
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 py-3"
            onClick={props.onAddons}
          >
            <Puzzle className="h-5 w-5" /> Add-ons
          </button>
        )}
        {props.onManage && (
          <button
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 py-3"
            onClick={props.onManage}
          >
            <MonitorSmartphone className="h-5 w-5" /> Devices, backup and status
          </button>
        )}
        <button
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 py-3 disabled:opacity-40"
          disabled={!props.onEdit}
          onClick={props.onEdit}
        >
          <Pencil className="h-5 w-5" /> Edit layout
        </button>
      </div>
    </div>
  );
}
