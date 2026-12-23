import { useEffect, useState } from 'react';
import type { ClientMessage, CodePlace, ServerMessage } from '@controllerdeck/protocol';
import { socket } from '../net/socket';

interface Link {
  send(msg: ClientMessage): boolean;
  onMessage(fn: (m: ServerMessage) => void): () => void;
}

const ERRORS: Record<string, string> = {
  answers_busy: 'Another code is open, or there were too many wrong ones. Try again in 2 minutes.',
  answers_none: 'Ask for a new code.',
  answers_expired: 'The code expired. Ask for a new one.',
  answers_wrong_code: 'Wrong code.',
  answers_cancelled: 'Too many wrong codes. Try again in 2 minutes.',
  answers_notify_failed:
    'The PC could not show the code. Install a notification service on it (mako, for example), or start ControllerDeck in a terminal.',
};

/**
 * Settings → "Answer Claude from this phone" (09/05). The PC keeps it for this phone, not the
 * synced config, and turns it on only for the code that it shows. Rendered while connected.
 */
export function AnswerSetting({ link = socket }: { link?: Link }) {
  /** This phone, as the PC knows it. */
  const [me, setMe] = useState<{ id: string; on: boolean } | null>(null);
  const [step, setStep] = useState<'closed' | 'explain' | 'code'>('closed');
  const [code, setCode] = useState('');
  const [place, setPlace] = useState<CodePlace>('notification');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const off = link.onMessage((m) => {
      if (m.type === 'devices') {
        const d = m.devices.find((x) => x.current);
        setMe(d ? { id: d.deviceId, on: d.claudeAnswers === true } : null);
        if (d?.claudeAnswers) setStep('closed');
      } else if (m.type === 'code.shown') {
        setPlace(m.where);
      } else if (m.type === 'error' && m.code in ERRORS) {
        setError([ERRORS[m.code], m.message].filter(Boolean).join(' '));
        setCode('');
        if (m.code !== 'answers_wrong_code') setStep('explain');
      }
    });
    link.send({ type: 'devices.list' });
    return off;
  }, [link]);

  if (!me) return null;
  const toggle = () => {
    setError(null);
    if (me.on) link.send({ type: 'claude.answers.off', deviceId: me.id });
    setStep(!me.on && step === 'closed' ? 'explain' : 'closed');
  };
  return (
    <div>
      <label className="flex items-center justify-between gap-3 py-3">
        <span>Answer Claude from this phone</span>
        <input
          type="checkbox"
          className="h-6 w-6 shrink-0 accent-sky-500"
          // Only what the PC says: not checked while the code is still missing.
          checked={me.on}
          onChange={toggle}
        />
      </label>
      {step !== 'closed' && (
        <div className="mb-3 flex flex-col gap-3 rounded-xl bg-slate-800/60 p-3 text-sm">
          <p>
            This phone could then let Claude <strong>run commands and change files</strong> on the
            PC. So could anyone who can touch the phone while the deck is open. Without it, this
            phone still shows what Claude asks.
          </p>
          {step === 'explain' ? (
            <button
              type="button"
              className="rounded-xl bg-sky-700 py-3 font-medium"
              onClick={() => {
                setError(null);
                setCode('');
                setPlace('notification');
                if (link.send({ type: 'claude.answers.request' })) setStep('code');
              }}
            >
              Show a code on the PC
            </button>
          ) : (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setError(null);
                link.send({ type: 'claude.answers.confirm', code });
              }}
            >
              <input
                aria-label="Code shown on the PC"
                placeholder="Code on the PC"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                className="min-w-0 flex-1 rounded-xl bg-slate-950 px-3 py-3 text-lg tracking-widest placeholder:text-sm placeholder:tracking-normal"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
              <button
                type="submit"
                disabled={code.length !== 6}
                className="rounded-xl bg-sky-700 px-4 font-medium disabled:opacity-40"
              >
                Turn on
              </button>
            </form>
          )}
          {step === 'code' && place === 'terminal' && (
            <p>The code is in the terminal where ControllerDeck runs.</p>
          )}
          {error && (
            <p role="alert" className="text-rose-300">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
