import { useEffect } from 'react';
import { createStore, useStore } from 'zustand';
import type {
  ClaudeAnswer,
  ClaudeAskMessage,
  ClientMessage,
  ServerMessage,
} from '@controllerdeck/protocol';
import { useDocumentVisible } from './status';

// Claude's open request in full (09/05). The PC sends it only while the sheet shows its
// session, so this store asks for one session at a time and forgets the request when it is let go.

export interface AskSocket {
  send(msg: ClientMessage): boolean;
  onMessage(fn: (m: ServerMessage) => void): () => void;
  onState(fn: (s: string) => void): () => void;
}

interface AskState {
  /** The PC's last message about the watched session; null = none yet. */
  current: ClaudeAskMessage | null;
  /** The request whose answer is on its way. */
  sent: string | null;
  /** Why the last answer didn't count. */
  error: string | null;
}
const EMPTY: AskState = { current: null, sent: null, error: null };

const ERRORS: Record<string, string> = {
  ask_not_allowed: 'This phone may not answer any more. Answer on the PC.',
  ask_closed: 'No longer open here. Answer on the PC.',
  ask_refused: 'The PC didn’t accept this answer. Answer there.',
};

export function createClaudeAskSync(socket: AskSocket) {
  const store = createStore<AskState>()(() => EMPTY);
  let watched: string | null = null;
  /** `hello.ok` seen on this connection. */
  let ready = false;

  const watch = (sessionId: string | null) => {
    if (sessionId === watched) return;
    watched = sessionId;
    store.setState(EMPTY);
    if (ready) socket.send({ type: 'claude.watch', sessionId });
  };

  socket.onMessage((m) => {
    if (m.type === 'hello.ok') {
      ready = true;
      if (watched) socket.send({ type: 'claude.watch', sessionId: watched });
    } else if (m.type === 'claude.ask' && m.sessionId === watched)
      store.setState((s) =>
        m.ask && m.ask.askId === s.current?.ask?.askId ? { current: m } : { ...EMPTY, current: m },
      );
    else if (m.type === 'error' && m.code in ERRORS)
      store.setState({ sent: null, error: ERRORS[m.code]! });
  });
  socket.onState((s) => {
    if (s === 'open') return;
    ready = false;
    store.setState(EMPTY);
  });

  /** Sent once: after that the PC says what became of it. */
  const answer = (a: Omit<ClaudeAnswer, 'type'>) => {
    if (store.getState().sent === a.askId) return;
    if (socket.send({ type: 'claude.answer', ...a }))
      store.setState({ sent: a.askId, error: null });
  };
  return { store, watch, answer };
}

type AskSync = ReturnType<typeof createClaudeAskSync>;
let sync: AskSync | null = null;
const NONE = createStore<AskState>()(() => EMPTY);

/** Connects the store to the socket (call from App, or a test). */
export function initClaudeAskSync(socket: AskSocket): AskSync {
  sync ??= createClaudeAskSync(socket);
  return sync;
}

export const sendAnswer = (a: Omit<ClaudeAnswer, 'type'>) => sync?.answer(a);
export const useAnswerState = () => useStore(sync?.store ?? NONE);

/** The open request of this session, while the app is in front. For one place at a time. */
export function useClaudeAsk(sessionId: string | null): ClaudeAskMessage | null {
  const visible = useDocumentVisible();
  const id = visible ? sessionId : null;
  useEffect(() => {
    if (!id) return;
    sync?.watch(id);
    return () => sync?.watch(null);
  }, [id]);
  return useStore(sync?.store ?? NONE, (s) => s.current);
}
