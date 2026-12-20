import { Pencil } from 'lucide-react';
import type { Settings } from '../device/settings';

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

export function SettingsSheet(props: {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  onClose: () => void;
  /** Enters edit mode; undefined while editing is not possible (offline, pairing). */
  onEdit?: () => void;
}) {
  const { settings, update } = props;
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  };
  return (
    <div className="fixed inset-0 z-10 flex items-end bg-black/50" onClick={props.onClose}>
      <div
        className="w-full rounded-t-2xl bg-slate-900 p-5 pb-8"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-2 text-lg font-semibold">Settings</h2>
        <Toggle
          label="Vibration"
          checked={settings.vibration}
          onChange={(v) => update({ vibration: v })}
        />
        <Toggle
          label="Keep screen awake"
          checked={settings.keepAwake}
          onChange={(v) => update({ keepAwake: v })}
        />
        <button className="mt-2 w-full rounded-xl bg-slate-800 py-3" onClick={toggleFullscreen}>
          Toggle full screen
        </button>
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
