import { Switch } from '../../builder/form/ui';
import type { TileEditorProps } from '../define';
import { trackpadProps } from './Trackpad';

function Range(props: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  show: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={props.id} className="flex justify-between font-medium">
        <span>{props.label}</span>
        <span className="tabular-nums text-slate-400">{props.show(props.value)}</span>
      </label>
      <input
        id={props.id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="w-full accent-sky-400"
      />
    </div>
  );
}

/** Pointer speed, acceleration and scroll direction. */
export function TrackpadEditor({ tile, onChange }: TileEditorProps) {
  const p = trackpadProps(tile);
  const set = (patch: Partial<typeof p>) => onChange({ props: { ...p, ...patch } });
  return (
    <div className="flex flex-col gap-5">
      <Range
        id="trackpad-sensitivity"
        label="Pointer speed"
        value={p.sensitivity}
        min={0.25}
        max={4}
        step={0.25}
        show={(v) => `${v}×`}
        onChange={(sensitivity) => set({ sensitivity })}
      />
      <Range
        id="trackpad-acceleration"
        label="Acceleration"
        value={p.acceleration}
        min={0}
        max={2}
        step={0.25}
        show={(v) => (v === 0 ? 'Off' : `${v}`)}
        onChange={(acceleration) => set({ acceleration })}
      />
      <div className="flex items-center justify-between gap-3">
        <span>
          <span className="block font-medium">Natural scrolling</span>
          <span className="block text-sm text-slate-400">Content follows your fingers</span>
        </span>
        <Switch
          checked={p.naturalScroll}
          label="Natural scrolling"
          onChange={(naturalScroll) => set({ naturalScroll })}
        />
      </div>
    </div>
  );
}
