import { useEffect, useLayoutEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import type { Page } from '@controllerdeck/protocol';
import { isTileDragging } from './Grid';
import { PageVisible } from '../state/status';
import { NO_SWIPE_ATTR } from './gestures';
import * as sound from '../device/sound';

/** Share of the width a swipe must travel to change page. */
const FLIP = 0.18;
/** Movement before a touch counts as a horizontal swipe (px). */
const SLOP = 12;
const SETTLE = 'transform 220ms ease-out';

let pressed = false;
/**
 * A finger (or mouse button) is down on the deck: a tap, a swipe in progress or a tile
 * about to be dragged. Auto-switch waits, so the page never changes under the finger.
 */
export const isDeckPressed = () => pressed;

const offset = (index: number, dx: number) => `translateX(calc(${-index * 100}% + ${dx}px))`;

/**
 * Deck pages side by side: swipe left/right to change page, with dots at the bottom.
 * The strip follows the finger, then settles on the nearest page. Taps and the tiles'
 * long-press drag are left alone (a drag in progress never turns into a swipe).
 *
 * The strip's transform is written straight to the DOM (not React state), so following the
 * finger doesn't re-render every page's grid on each pointer move.
 */
export function PageDeck(props: {
  pages: Page[];
  index: number;
  onIndex: (i: number) => void;
  render: (page: Page) => ReactNode;
  /** A small note beside the dots (the "auto" mark); not shown when null. */
  hint?: ReactNode;
}) {
  const { pages, index } = props;
  const ref = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  /** The gesture: where it started and which page was shown then (the index may change mid-swipe). */
  const start = useRef<{
    x: number;
    y: number;
    index: number;
    pointerId: number;
    swiping: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const mounted = useRef(false);

  // Settle on the current page; animated except on the first render.
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    el.style.transition = mounted.current ? SETTLE : 'none';
    el.style.transform = offset(index, 0);
    mounted.current = true;
  }, [index]);

  // Another page is shown (swipe, context rule, page button). By id, not index: a page added
  // or moved elsewhere in the profile is not a page turn, and neither is the first render.
  const pageId = pages[index]?.id;
  const shownId = useRef(pageId);
  useEffect(() => {
    if (shownId.current !== pageId) sound.pageTurn();
    shownId.current = pageId;
  }, [pageId]);

  // Unmounting mid-gesture (profile switch, edit mode) must not leave the deck "pressed".
  useEffect(
    () => () => {
      pressed = false;
    },
    [],
  );

  const onPointerDown = (e: PointerEvent) => {
    if (!e.isPrimary) return;
    pressed = true;
    if (pages.length < 2) return;
    // Surfaces with their own drag gestures (slider track, trackpad) never start a page swipe.
    if (e.target instanceof Element && e.target.closest(`[${NO_SWIPE_ATTR}]`)) return;
    start.current = { x: e.clientX, y: e.clientY, index, pointerId: e.pointerId, swiping: false };
  };
  const onPointerMove = (e: PointerEvent) => {
    const s = start.current;
    if (!s || e.pointerId !== s.pointerId || isTileDragging()) return;
    const mx = e.clientX - s.x;
    const my = e.clientY - s.y;
    if (!s.swiping) {
      if (Math.abs(mx) < SLOP || Math.abs(mx) < 1.5 * Math.abs(my)) return;
      s.swiping = true;
      // Keep getting moves (and the release) even when the pointer leaves the deck/window.
      try {
        ref.current?.setPointerCapture(e.pointerId);
      } catch {
        // the pointer is already gone: the up/cancel/leave handlers end the swipe
      }
    }
    // Rubber band past the first and last page.
    const edge = (mx > 0 && s.index === 0) || (mx < 0 && s.index === pages.length - 1);
    const el = strip.current;
    if (el) {
      el.style.transition = 'none';
      el.style.transform = offset(s.index, edge ? mx / 3 : mx);
    }
  };
  const end = (e: PointerEvent, commit: boolean) => {
    if (e.isPrimary) pressed = false;
    const s = start.current;
    if (!s || e.pointerId !== s.pointerId) return;
    start.current = null;
    if (!s.swiping) return;
    try {
      if (ref.current?.hasPointerCapture(e.pointerId))
        ref.current.releasePointerCapture(e.pointerId);
    } catch {
      // already released
    }
    const w = ref.current?.clientWidth || 1;
    const mx = e.clientX - s.x;
    // Back to the page shown now; a page change below animates on from here.
    const el = strip.current;
    if (el) {
      el.style.transition = SETTLE;
      el.style.transform = offset(index, 0);
    }
    suppressClick.current = true;
    window.setTimeout(() => (suppressClick.current = false), 0);
    if (!commit) return;
    if (mx < -w * FLIP && s.index < pages.length - 1) props.onIndex(s.index + 1);
    else if (mx > w * FLIP && s.index > 0) props.onIndex(s.index - 1);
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
      // Capture lost without a pointerup (the browser took the pointer): snap back.
      // Only the deck's own capture: on touch the browser captures the finger to the tile it
      // landed on, and taking it over fires lostpointercapture there, which bubbles up here.
      onLostPointerCapture={(e) => {
        if (e.target === ref.current) end(e, false);
      }}
      // A mouse leaving without capture (capture refused): don't leave the strip offset.
      onPointerLeave={(e) => {
        if (!ref.current?.hasPointerCapture?.(e.pointerId)) end(e, false);
      }}
      onClickCapture={(e) => {
        if (suppressClick.current) e.stopPropagation();
      }}
    >
      <div className="flex h-full" data-testid="page-strip" ref={strip}>
        {pages.map((p, i) => (
          <div
            key={p.id}
            className="h-full w-full shrink-0"
            aria-hidden={i !== index || undefined}
            // Off-screen pages can't take taps or focus.
            inert={i !== index}
          >
            {/* Status tiles on the other pages stay unsubscribed (no PC work for them). */}
            <PageVisible value={i === index}>{props.render(p)}</PageVisible>
          </div>
        ))}
      </div>
      {(pages.length > 1 || props.hint) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0.5 flex items-center justify-center gap-2">
          {pages.length > 1 && (
            <div
              className="flex gap-1.5"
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
          {props.hint}
        </div>
      )}
    </div>
  );
}
