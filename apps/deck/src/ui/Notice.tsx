import { useNotice } from '../state/notice';

/** The notice, over everything and never in the way of a tap. */
export function Notice() {
  const text = useNotice();
  if (!text) return null;
  return (
    <div
      role="status"
      data-testid="notice"
      className="deck-popup pointer-events-none fixed inset-x-0 top-3 z-30 mx-auto w-fit max-w-[min(92vw,28rem)] rounded-2xl bg-slate-900/95 px-4 py-3 text-center text-sm font-medium break-words shadow-2xl ring-1 ring-white/15"
    >
      {text}
    </div>
  );
}
