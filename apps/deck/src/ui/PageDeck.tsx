import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { Page } from '@controllerdeck/protocol';
import { isTileDragging } from './Grid';

/** Share of the width a swipe must travel to change page. */
const FLIP = 0.18;
/** Movement before a touch counts as a horizontal swipe (px). */
const SLOP = 12;

/**
 * Deck pages side by side: swipe left/right to change page, with dots at the bottom.
 * The strip follows the finger, then settles on the nearest page. Taps and the tiles'
 * long-press drag are left alone (a drag in progress never turns into a swipe).
 */
export function PageDeck(props: {
  pages: Page[];
  index: number;
  onIndex: (i: number) => void;
  render: (page: Page) => ReactNode;
}) {
  const { pages, index } = props;
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; swiping: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [dx, setDx] = useState<number | null>(null);

  const onPointerDown = (e: PointerEvent) => {
    if (pages.length < 2 || !e.isPrimary) return;
    start.current = { x: e.clientX, y: e.clientY, swiping: false };
  };
  const onPointerMove = (e: PointerEvent) => {
    const s = start.current;
    if (!s || isTileDragging()) return;
    const mx = e.clientX - s.x;
    const my = e.clientY - s.y;
    if (!s.swiping) {
      if (Math.abs(mx) < SLOP || Math.abs(mx) < 1.5 * Math.abs(my)) return;
      s.swiping = true;
    }
    // Rubber band past the first and last page.
    const edge = (mx > 0 && index === 0) || (mx < 0 && index === pages.length - 1);
    setDx(edge ? mx / 3 : mx);
  };
  const end = (e: PointerEvent, commit: boolean) => {
    const s = start.current;
    start.current = null;
    if (!s?.swiping) return;
    const w = ref.current?.clientWidth || 1;
    const mx = e.clientX - s.x;
    setDx(null);
    suppressClick.current = true;
    window.setTimeout(() => (suppressClick.current = false), 0);
    if (!commit) return;
    if (mx < -w * FLIP && index < pages.length - 1) props.onIndex(index + 1);
    else if (mx > w * FLIP && index > 0) props.onIndex(index - 1);
  };

  return (
    <div
      ref={ref}
      className="relative h-full overflow-hidden"
      // No browser panning here: the deck handles horizontal swipes itself.
      style={{ touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => end(e, true)}
      onPointerCancel={(e) => end(e, false)}
      onClickCapture={(e) => {
        if (suppressClick.current) e.stopPropagation();
      }}
    >
      <div
        className="flex h-full"
        data-testid="page-strip"
        style={{
          transform: `translateX(calc(${-index * 100}% + ${dx ?? 0}px))`,
          transition: dx === null ? 'transform 220ms ease-out' : 'none',
        }}
      >
        {pages.map((p, i) => (
          <div
            key={p.id}
            className="h-full w-full shrink-0"
            aria-hidden={i !== index || undefined}
            // Off-screen pages can't take taps or focus.
            inert={i !== index}
          >
            {props.render(p)}
          </div>
        ))}
      </div>
      {pages.length > 1 && (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0.5 flex justify-center gap-1.5"
          aria-label={`Page ${index + 1} of ${pages.length}`}
          role="status"
        >
          {pages.map((p, i) => (
            <span
              key={p.id}
              className={`h-1.5 rounded-full transition-all ${
                i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/35'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
