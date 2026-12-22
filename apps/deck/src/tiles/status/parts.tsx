import type { ReactNode } from 'react';

// The lines a status tile's face is made of.

/** Shown in place of a value the deck doesn't have. */
export const NO_DATA = '—';

export function Line(props: { className?: string; wrap?: boolean; children: ReactNode }) {
  return (
    <span
      className={`max-w-full leading-tight ${props.wrap ? 'line-clamp-2 px-1 text-center' : 'block truncate px-1.5'} ${props.className ?? ''}`}
    >
      {props.children}
    </span>
  );
}
/** The big value: shrinks with the tile (`@container` in StatusBody), so 1×1 still shows it whole. */
export const Big = (props: { children: string }) => (
  <span
    data-testid="big-value"
    className="block max-w-full truncate text-[clamp(1rem,26cqw,1.875rem)] leading-tight font-bold tabular-nums"
  >
    {props.children}
  </span>
);
export const Caption = (props: { children: ReactNode }) => (
  <Line className="text-xs font-semibold opacity-75">{props.children}</Line>
);
