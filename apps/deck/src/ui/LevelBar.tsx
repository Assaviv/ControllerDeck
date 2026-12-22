import { levelOf, type Level } from './claudeText';

const FILL: Record<Level, string> = {
  normal: 'bg-current',
  high: 'bg-amber-400',
  full: 'bg-red-500',
};
const PILL: Record<Level, string> = {
  normal: '',
  high: 'rounded-md bg-amber-400 px-1 text-slate-950 [text-shadow:none]',
  full: 'rounded-md bg-red-600 px-1 text-white [text-shadow:none]',
};

/** Classes for the number itself: amber from 80%, red from 95%, readable on any tile colour. */
export const levelCls = (percent: number | undefined) =>
  percent === undefined ? '' : PILL[levelOf(percent)];

/** How full something is. Read as "Context, 62 percent"; the number is always shown next to it. */
export function LevelBar({ label, percent }: { label: string; percent: number }) {
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(100, percent)}
      aria-valuetext={`${percent} percent`}
      className="h-2 w-full overflow-hidden rounded-full bg-black/25"
    >
      <div
        data-testid="level-bar"
        data-level={levelOf(percent)}
        className={`h-full rounded-full transition-[width] duration-500 ${FILL[levelOf(percent)]}`}
        style={{ width: `${Math.min(100, percent)}%` }}
      />
    </div>
  );
}
