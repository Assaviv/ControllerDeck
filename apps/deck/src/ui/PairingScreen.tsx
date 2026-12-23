import { useState } from 'react';
import type { CodePlace } from '@controllerdeck/protocol';

/** What a desktop browser is called unless the user types another name. */
export const PC_BROWSER = 'PC browser';

/** A desktop browser pairs as "PC browser" (03/07); anything mobile as a phone. */
export function isPcBrowser(ua = navigator.userAgent): boolean {
  return !/Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}

export function PairingScreen(props: {
  error: string | null;
  codeRequested: boolean;
  codePlace: CodePlace;
  connected: boolean;
  requestCode: (deviceName: string) => void;
  confirmCode: (code: string) => void;
}) {
  const pc = isPcBrowser();
  const [name, setName] = useState(pc ? PC_BROWSER : 'Android phone');
  const [code, setCode] = useState('');

  return (
    <div className="mx-auto flex max-w-sm flex-col gap-4 p-6">
      <h1 className="text-2xl font-semibold">Pair this {pc ? 'browser' : 'phone'}</h1>
      <p className="text-slate-400">
        {props.codeRequested && props.codePlace === 'terminal'
          ? 'Your PC can’t show notifications. The 6-digit code is in the terminal where ControllerDeck runs. Type it here.'
          : 'A 6-digit code will appear as a notification on your PC. Type it here.'}
      </p>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-slate-400">Device name</span>
        <input
          className="rounded-xl bg-slate-800 px-4 py-3"
          value={name}
          maxLength={64}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <button
        className="rounded-xl bg-sky-600 py-3 font-medium disabled:opacity-40"
        disabled={!props.connected || !name.trim()}
        onClick={() => props.requestCode(name.trim())}
      >
        {props.codeRequested ? 'Send a new code' : 'Show code on PC'}
      </button>
      {props.codeRequested && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            props.confirmCode(code);
            setCode('');
          }}
        >
          <input
            className="rounded-xl bg-slate-800 px-4 py-3 text-center text-3xl tracking-[0.5em]"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            autoFocus
          />
          <button
            className="rounded-xl bg-emerald-600 py-3 font-medium disabled:opacity-40"
            disabled={code.length !== 6}
          >
            Pair
          </button>
        </form>
      )}
      {props.error && <p className="text-rose-400">{props.error}</p>}
    </div>
  );
}
