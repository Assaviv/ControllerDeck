import { useState } from 'react';
import { useOutput } from '../state/output';

/** Bottom sheet with the text a connector returned, and a button to copy it on the phone. */
export function OutputSheet() {
  const text = useOutput((s) => s.text);
  const title = useOutput((s) => s.title);
  const close = useOutput((s) => s.close);
  const [copied, setCopied] = useState<'idle' | 'ok' | 'err'>('idle');
  if (text === null) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('ok');
    } catch {
      setCopied('err');
    }
  };
  const done = () => {
    setCopied('idle');
    close();
  };

  return (
    <div className="fixed inset-0 z-20 flex items-end bg-black/50" onClick={done}>
      <div
        role="dialog"
        aria-label={title}
        className="flex max-h-[80%] w-full flex-col rounded-t-2xl bg-slate-900 p-5 pb-8"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-3 text-lg font-semibold">{title}</h2>
        <pre
          dir="auto"
          className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-slate-800 p-3 text-sm"
        >
          {text}
        </pre>
        <div className="mt-4 flex gap-3">
          <button type="button" className="flex-1 rounded-xl bg-slate-800 py-3" onClick={done}>
            Close
          </button>
          <button
            type="button"
            className="flex-1 rounded-xl bg-sky-600 py-3 font-medium"
            onClick={copy}
          >
            {copied === 'ok' ? 'Copied' : copied === 'err' ? 'Copy failed' : 'Copy on phone'}
          </button>
        </div>
      </div>
    </div>
  );
}
