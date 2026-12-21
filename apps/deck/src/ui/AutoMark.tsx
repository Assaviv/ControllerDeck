import { Wand2 } from 'lucide-react';

/**
 * The tiny "auto" note by the page dots: a rule (or the no-match fallback) picked the page
 * on screen, for `app`. Faint and small, so it explains a jump without taking room; App
 * hides it after a manual navigation, and edit mode doesn't render the deck at all.
 */
export function AutoMark(props: { app: string }) {
  return (
    <span
      role="note"
      aria-label={`Page switched automatically for ${props.app}`}
      className="flex max-w-[45%] items-center gap-1 text-[10px] leading-none text-white/45"
    >
      <Wand2 className="h-2.5 w-2.5 shrink-0" aria-hidden />
      <span className="truncate" aria-hidden>
        {props.app}
      </span>
    </span>
  );
}
