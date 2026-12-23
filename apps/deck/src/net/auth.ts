import { useEffect, useState } from 'react';
import { del, get, set } from 'idb-keyval';
import { PROTOCOL_VERSION, type CodePlace } from '@controllerdeck/protocol';
import { socket } from './socket';

const TOKEN_KEY = 'controllerdeck.token';

export type AuthPhase = 'connecting' | 'pairing' | 'ready';

const ERRORS: Record<string, string> = {
  pair_busy: 'Another pairing is in progress. Try again in 2 minutes.',
  pair_none: 'No pairing in progress. Request a new code.',
  pair_expired: 'The code expired. Request a new one.',
  pair_wrong_code: 'Wrong code.',
  pair_cancelled: 'Too many wrong codes. Request a new one.',
  notify_failed:
    'The PC could not show the code. Install a notification service on it (mako, for example), or start ControllerDeck in a terminal.',
};

/** Sends `hello` on every (re)connect and drives the pairing screen. */
export function useAuth() {
  const [phase, setPhase] = useState<AuthPhase>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [codeRequested, setCodeRequested] = useState(false);
  const [codePlace, setCodePlace] = useState<CodePlace>('notification');

  useEffect(() => {
    const hello = async () => {
      const token = await get<string>(TOKEN_KEY);
      if (!token) {
        setPhase('pairing');
        return;
      }
      socket.send({ type: 'hello', v: PROTOCOL_VERSION, token });
    };
    const offOpen = socket.onOpen(() => void hello());
    const offState = socket.onState((s) => {
      if (s !== 'open') setPhase((p) => (p === 'ready' ? 'connecting' : p));
    });
    const offMsg = socket.onMessage((m) => {
      switch (m.type) {
        case 'hello.ok':
          setError(null);
          setCodeRequested(false);
          setPhase('ready');
          break;
        case 'auth.failed':
          // Revoked or unknown token: forget it and pair again.
          void del(TOKEN_KEY);
          setPhase('pairing');
          break;
        case 'code.shown':
          setCodePlace(m.where);
          break;
        case 'pair.ok':
          void set(TOKEN_KEY, m.token).then(() =>
            socket.send({ type: 'hello', v: PROTOCOL_VERSION, token: m.token }),
          );
          break;
        case 'error':
          if (m.code in ERRORS) {
            setError([ERRORS[m.code], m.message].filter(Boolean).join(' '));
            if (m.code !== 'pair_wrong_code') setCodeRequested(false);
          }
          break;
      }
    });
    if (socket.state === 'open') void hello();
    return () => {
      offOpen();
      offState();
      offMsg();
    };
  }, []);

  return {
    phase,
    error,
    codeRequested,
    codePlace,
    requestCode: (deviceName: string) => {
      setError(null);
      setCodePlace('notification');
      if (socket.send({ type: 'pair.request', deviceName })) setCodeRequested(true);
    },
    confirmCode: (code: string) => {
      setError(null);
      socket.send({ type: 'pair.confirm', code });
    },
  };
}
