import {
  SLIDER_ORIENTATIONS,
  SLIDER_STYLES,
  SLIDER_TARGETS,
  type SliderOrientation,
  type SliderStyle,
} from '@controllerdeck/protocol';
import type { TileEditorProps } from '../define';
import { Choices } from '../status/StatusEditor';
import { TARGET_NAMES, readSliderProps } from './logic';

const ORIENTATION_NAMES: Record<SliderOrientation, string> = {
  vertical: 'Vertical',
  horizontal: 'Horizontal',
};
const STYLE_NAMES: Record<SliderStyle, string> = { bar: 'Bar', dial: 'Dial' };

const HINTS = {
  volume: 'Sets the PC volume (up to 100%).',
  brightness: 'Sets the screen backlight (laptops; not desktop monitors).',
  seek: 'Moves through the playing track.',
  scroll: 'Pull away from the middle to scroll; let go to stop.',
} as const;

/** Inspector fields: what the slider drives, and how it looks. */
export function SliderEditor({ tile, onChange }: TileEditorProps) {
  const p = readSliderProps(tile);
  const set = (patch: Partial<typeof p>) => onChange({ props: { ...p, ...patch } });
  return (
    <div className="flex flex-col gap-4">
      <Choices
        legend="Controls"
        options={SLIDER_TARGETS}
        names={TARGET_NAMES}
        value={p.target}
        onPick={(target) => set({ target })}
      />
      <p className="-mt-2 text-sm text-slate-400">{HINTS[p.target]}</p>
      <Choices
        legend="Look"
        options={SLIDER_STYLES}
        names={STYLE_NAMES}
        value={p.style}
        onPick={(style) => set({ style })}
      />
      {/* A dial turns the same way whatever the tile's shape. */}
      {p.style === 'bar' && (
        <Choices
          legend="Direction"
          options={SLIDER_ORIENTATIONS}
          names={ORIENTATION_NAMES}
          value={p.orientation}
          onPick={(orientation) => set({ orientation })}
        />
      )}
    </div>
  );
}
