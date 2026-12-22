import { useEffect, useState } from 'react';
import { Keyboard } from 'lucide-react';
import {
  KEY_GROUPS,
  MODIFIERS,
  formatCombo,
  keyFromCode,
  modsOf,
  parseCombo,
  type Modifier,
} from '../keys';
import { isPcBrowser } from '../../ui/PairingScreen';
import { inputCls } from './ui';

/**
 * A real keyboard is likely: offer "Record". Every PC browser, because some don't report the
 * mouse; on a phone or tablet, only with a mouse connected.
 */
const hasKeyboard = () => isPcBrowser() || !!window.matchMedia?.('(any-pointer: fine)').matches;

/**
 * Keyboard shortcut picker: tap modifier chips (Ctrl/Alt/Shift/Super) and choose a key.
 * Saves `Ctrl+Shift+T` (modifiers first, in a fixed order). On a PC, "Record" captures the
 * next key press instead.
 */
export function KeyComboField(props: { value: string; onChange: (v: string) => void }) {
  const combo = parseCombo(props.value);
  const [recording, setRecording] = useState(false);
  const [canRecord] = useState(hasKeyboard);

  const set = (mods: Modifier[], key: string) => props.onChange(formatCombo({ mods, key }));
  const toggle = (m: Modifier) =>
    set(combo.mods.includes(m) ? combo.mods.filter((x) => x !== m) : [...combo.mods, m], combo.key);

  const { onChange } = props;
  useEffect(() => {
    if (!recording) return;
    let held: Modifier[] = [];
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const key = keyFromCode(e.code);
      if (key) {
        onChange(formatCombo({ mods: modsOf(e), key }));
        setRecording(false);
      } else held = modsOf(e);
    };
    // Only modifiers pressed and released (e.g. Super alone): record them. A key released here
    // was never seen going down: the browser kept it for itself (Alt+Left is Back in Zen).
    // Without a modifier it is the Enter that pressed "Record".
    const up = (e: KeyboardEvent) => {
      e.preventDefault();
      if (!held.length) return;
      const key = keyFromCode(e.code);
      onChange(formatCombo({ mods: key ? modsOf(e) : held, key: key ?? '' }));
      setRecording(false);
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
    };
  }, [recording, onChange]);

  const shown = props.value ? props.value.split('+') : [];
  const known = KEY_GROUPS.some((g) => g.keys.some((k) => k.value === combo.key));

  return (
    <div className="flex flex-col gap-3">
      <div
        aria-live="polite"
        data-testid="combo-preview"
        className="flex min-h-14 flex-wrap items-center justify-center gap-1 rounded-xl bg-slate-950/50 p-2"
      >
        {shown.length ? (
          shown.map((k, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <span className="text-slate-500">+</span>}
              <kbd className="rounded-lg border-b-4 border-slate-600 bg-slate-700 px-3 py-1 font-mono text-lg">
                {k}
              </kbd>
            </span>
          ))
        ) : (
          <span className="text-slate-500">No keys yet</span>
        )}
      </div>
      <div className="grid grid-cols-4 gap-2">
        {MODIFIERS.map((m) => {
          const on = combo.mods.includes(m);
          return (
            <button
              key={m}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(m)}
              className={`min-h-12 rounded-xl font-semibold ${
                on ? 'bg-violet-600 text-white' : 'bg-slate-800 text-slate-200'
              }`}
            >
              {m}
            </button>
          );
        })}
      </div>
      <select
        aria-label="Key"
        className={inputCls}
        value={combo.key}
        onChange={(e) => set(combo.mods, e.target.value)}
      >
        <option value="">
          {combo.mods.length ? 'No other key (only the modifiers)' : 'Choose a key…'}
        </option>
        {!known && combo.key && <option value={combo.key}>{combo.key}</option>}
        {KEY_GROUPS.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.keys.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label ?? k.value}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {canRecord && (
        <button
          type="button"
          onClick={() => setRecording((r) => !r)}
          className={`flex min-h-12 items-center justify-center gap-2 rounded-xl ${
            recording ? 'animate-pulse bg-rose-600' : 'bg-slate-800'
          }`}
        >
          <Keyboard className="h-5 w-5" />
          {recording ? 'Press the shortcut now… (tap to cancel)' : 'Record from my keyboard'}
        </button>
      )}
    </div>
  );
}
