import { createStore, useStore } from 'zustand';
import {
  PROMPT_TEXT_MAX,
  type ClientMessage,
  type PromptRequest,
  type Result,
  type ServerMessage,
} from '@controllerdeck/protocol';

export interface PromptState {
  /** The prompt the PC is waiting on, or null. */
  current: PromptRequest | null;
  /** Sends the typed text (trimmed to the max), or null to cancel, and closes the sheet. */
  answer(text: string | null): void;
  receive(msg: ServerMessage): void;
  /** The socket dropped: the daemon cancels the prompt on its side. */
  disconnected(): void;
}

export interface PromptDeps {
  send(msg: ClientMessage): boolean;
}

export function createPromptStore(deps: PromptDeps) {
  return createStore<PromptState>()((set, get) => ({
    current: null,
    answer: (text) => {
      const cur = get().current;
      if (!cur) return;
      set({ current: null });
      deps.send({
        type: 'prompt.response',
        promptId: cur.promptId,
        text: text === null ? null : text.slice(0, PROMPT_TEXT_MAX),
      });
    },
    receive: (msg) => {
      if (msg.type !== 'prompt.request') return;
      // Only one prompt at a time: a newer one replaces (and cancels) the old.
      if (get().current) get().answer(null);
      set({ current: msg });
    },
    disconnected: () => set({ current: null }),
  }));
}

/** A cancelled prompt is not a failure: no red flash, no error vibration. */
export const isNeutral = (r: Pick<Result, 'ok' | 'error'>) => !r.ok && r.error === 'cancelled';

type PromptStore = ReturnType<typeof createPromptStore>;
let store: PromptStore | null = null;

/** Wires the prompt store to the socket. Call once, before the first render. */
export function initPromptSync(socket: {
  send(msg: ClientMessage): boolean;
  onMessage(fn: (m: ServerMessage) => void): () => void;
  onState(fn: (s: 'connecting' | 'open' | 'closed') => void): () => void;
}): void {
  if (store) return;
  const s = createPromptStore({ send: (m) => socket.send(m) });
  store = s;
  socket.onMessage((m) => s.getState().receive(m));
  socket.onState((st) => {
    if (st !== 'open') s.getState().disconnected();
  });
}

export function usePrompt<T>(selector: (s: PromptState) => T): T {
  if (!store) throw new Error('initPromptSync() not called');
  return useStore(store, selector);
}
