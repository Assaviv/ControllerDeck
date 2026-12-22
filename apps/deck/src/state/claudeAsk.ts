import { useEffect } from 'react';
import { createStore, useStore } from 'zustand';
import type { ClaudeAskMessage, ClientMessage, ServerMessage } from '@controllerdeck/protocol';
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
}

export function createClaudeAskSync(socket: AskSocket) {
  const store = createStore<AskState>()(() => ({ current: null }));
  let watched: string | null = null;
  /** `hello.ok` seen on this connection. */
  let ready = false;

  const watch = (sessionId: string | null) => {
    if (sessionId === watched) return;
    watched = sessionId;
    store.setState({ current: null });
    if (ready) socket.send({ type: 'claude.watch', sessionId });
  };

  socket.onMessage((m) => {
    if (m.type === 'hello.ok') {
      ready = true;
      if (watched) socket.send({ type: 'claude.watch', sessionId: watched });
    } else if (m.type === 'claude.ask' && m.sessionId === watched) store.setState({ current: m });
  });
  socket.onState((s) => {
    if (s === 'open') return;
    ready = false;
    store.setState({ current: null });
  });
  return { store, watch };
}

type AskSync = ReturnType<typeof createClaudeAskSync>;
let sync: AskSync | null = null;
const NONE = createStore<AskState>()(() => ({ current: null }));

/** Connects the store to the socket (call from App, or a test). */
export function initClaudeAskSync(socket: AskSocket): AskSync {
  sync ??= createClaudeAskSync(socket);
  return sync;
}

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
