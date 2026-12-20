import type { ReactNode } from 'react';

/** Bottom sheet on the phone, centred dialog on wide screens. Tapping the backdrop closes it. */
export function Sheet(props: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-30 flex items-end bg-black/50 land:items-center land:justify-center md:items-center md:justify-center"
      onClick={props.onClose}
    >
      <div
        role="dialog"
        aria-label={props.title}
        className="max-h-[90dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-slate-900 p-5 pb-8 land:max-w-lg land:rounded-2xl land:pb-5 md:max-w-md md:rounded-2xl md:pb-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-3 text-lg font-semibold">{props.title}</h2>
        {props.children}
      </div>
    </div>
  );
}
