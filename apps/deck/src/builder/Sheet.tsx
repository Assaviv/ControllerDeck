import type { ReactNode } from 'react';

/** Bottom sheet on the phone, centred dialog on wide screens. Tapping the backdrop closes it. */
export function Sheet(props: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-30 flex items-end bg-black/50 md:items-center md:justify-center"
      onClick={props.onClose}
    >
      <div
        role="dialog"
        aria-label={props.title}
        className="w-full rounded-t-2xl bg-slate-900 p-5 pb-8 md:max-w-md md:rounded-2xl md:pb-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-3 text-lg font-semibold">{props.title}</h2>
        {props.children}
      </div>
    </div>
  );
}
