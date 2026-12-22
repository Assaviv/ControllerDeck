import { Switch } from '../../builder/form/ui';
import type { TileEditorProps } from '../define';
import { keyboardProps } from './KeyboardTile';

function Toggle(props: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span>
        <span className="block font-medium">{props.label}</span>
        <span className="block text-sm text-slate-400">{props.hint}</span>
      </span>
      <Switch checked={props.checked} label={props.label} onChange={props.onChange} />
    </div>
  );
}

/** Quick keys on/off, and whether Enter is pressed after the text. */
export function KeyboardEditor({ tile, onChange }: TileEditorProps) {
  const p = keyboardProps(tile);
  const set = (patch: Partial<typeof p>) => onChange({ props: { ...p, ...patch } });
  return (
    <div className="flex flex-col gap-5">
      <Toggle
        label="Quick keys"
        hint="Esc, Tab, arrows, Ctrl+C, Backspace and Enter"
        checked={p.quickKeys}
        onChange={(quickKeys) => set({ quickKeys })}
      />
      <Toggle
        label="Press Enter after the text"
        hint="Sends a chat message or runs a command in one go"
        checked={p.sendEnter}
        onChange={(sendEnter) => set({ sendEnter })}
      />
    </div>
  );
}
