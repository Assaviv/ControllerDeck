import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

/**
 * Bottom sheet on the phone, centred dialog on landscape phones and wide screens.
 *
 * The title bar (with ✕) and the optional `footer` never scroll away: only the content
 * between them scrolls, inside a max height, so there is always a visible way out even
 * with a long list on a short landscape screen. Tapping the backdrop or Escape closes too.
 * `wide`: a roomier dialog for forms that lay out in columns on landscape / desktop.
 */
export function Sheet(props: {
  title: string;
  /** Shown in place of `title` when plain text isn't enough (a name in another script). */
  heading?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** Pinned under the content (actions like Done / Apply). */
  footer?: ReactNode;
}) {
  const { onClose } = props;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-30 flex items-end bg-black/50 land:items-center land:justify-center land:p-3 md:items-center md:justify-center md:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        className={`flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-slate-900 shadow-2xl land:max-h-full land:rounded-2xl md:max-h-[85dvh] md:rounded-2xl ${
          props.wide ? 'land:max-w-3xl md:max-w-2xl' : 'land:max-w-lg md:max-w-md'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 py-2 pr-2 pl-5">
          <h2 className="truncate text-lg font-semibold">{props.heading ?? props.title}</h2>
          <button
            type="button"
            aria-label="Close"
            className="rounded-xl p-2.5 text-slate-300 hover:bg-slate-800"
            onClick={onClose}
          >
            <X className="h-5 w-5" />
          </button>
        </header>
        <div
          className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 ${
            props.footer ? 'pb-4' : 'pb-8 land:pb-5 md:pb-5'
          }`}
        >
          {props.children}
        </div>
        {props.footer && (
          <footer className="shrink-0 border-t border-slate-800 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {props.footer}
          </footer>
        )}
      </div>
    </div>
  );
}
