import type { AlertSettings } from '../state/claudeAlerts';

const ALERTS: { key: Exclude<keyof AlertSettings, 'sayTitles'>; label: string }[] = [
  { key: 'alertDone', label: 'Claude is done' },
  { key: 'alertNeedsInput', label: 'Claude needs your input' },
  { key: 'alertError', label: 'Claude stopped on an error' },
  { key: 'alertSubagent', label: 'A subagent finished' },
  { key: 'alertLimit', label: 'Plan limit at 80% or 95%, or reset' },
];

/** Settings → Claude alerts: one switch per kind (09/04). */
export function ClaudeAlertsSection(props: {
  settings: AlertSettings;
  update: (patch: Partial<AlertSettings>) => void;
}) {
  return (
    <section className="my-3" aria-label="Claude alerts">
      <h3 className="text-sm text-slate-400">Claude alerts</h3>
      <p className="text-sm text-slate-500">
        On every page while the app is open, with the vibration, sound and voice set above.
      </p>
      {ALERTS.map(({ key, label }) => (
        <label key={key} className="flex items-center justify-between gap-3 py-3">
          <span>{label}</span>
          <input
            type="checkbox"
            className="h-6 w-6 shrink-0 accent-sky-500"
            checked={props.settings[key]}
            onChange={(e) => props.update({ [key]: e.target.checked })}
          />
        </label>
      ))}
    </section>
  );
}
