import { createStore, useStore } from 'zustand';
import type { Context, ServerMessage, WindowInfo } from '@controllerdeck/protocol';

/** How long the "focus changed" popup stays up. */
export const POPUP_MS = 1000;

export interface FocusState {
  /** Latest `context` from the daemon, or null before the first one. */
  ctx: Context | null;
  /** The window shown in the popup, or null when it is hidden. */
  popup: WindowInfo | null;
  receive(msg: ServerMessage): void;
  dismiss(): void;
  /**
   * The connection dropped: forget the context, so the first one after reconnecting counts
   * as a fresh start (no popup, no auto-switch) rather than a focus change.
   */
  reset(): void;
}

/** A different window got focus (not just a title change in the same window). */
export function focusMoved(prev: WindowInfo | null | undefined, next: WindowInfo | null) {
  if (!next) return false;
  if (!prev) return true;
  return prev.id !== next.id || prev.appId !== next.appId || prev.wmClass !== next.wmClass;
}

/** "Visual Studio Code": the .desktop name, else a tidy app id / wmClass. */
export function shortAppName(w: WindowInfo): string {
  if (w.appName) return w.appName;
  const raw = (w.appId ?? '').replace(/\.desktop$/, '') || w.wmClass || '';
  const last = raw.split('.').pop() ?? '';
  if (!last) return w.title || 'Unknown app';
  return last.charAt(0).toUpperCase() + last.slice(1);
}

export function createFocusStore() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return createStore<FocusState>()((set, get) => ({
    ctx: null,
    popup: null,
    receive: (msg) => {
      if (msg.type !== 'context') return;
      const prev = get().ctx;
      // The first context after (re)connecting is not a focus change.
      const show = prev !== null && focusMoved(prev.window, msg.window);
      set({ ctx: msg, ...(show ? { popup: msg.window } : {}) });
      if (show) {
        // Plain calls: browsers throw "Illegal invocation" for `obj.set = setTimeout; obj.set()`.
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => set({ popup: null }), POPUP_MS);
      }
    },
    dismiss: () => set({ popup: null }),
    reset: () => {
      if (timer) clearTimeout(timer);
      set({ ctx: null, popup: null });
    },
  }));
}

export const focusStore = createFocusStore();

export function initFocusSync(socket: {
  onMessage(fn: (m: ServerMessage) => void): () => void;
  onState(fn: (s: string) => void): () => void;
}) {
  const offMsg = socket.onMessage((m) => focusStore.getState().receive(m));
  const offState = socket.onState((st) => {
    if (st !== 'open') focusStore.getState().reset();
  });
  return () => {
    offMsg();
    offState();
  };
}

export function useFocus<T>(sel: (s: FocusState) => T): T {
  return useStore(focusStore, sel);
}
