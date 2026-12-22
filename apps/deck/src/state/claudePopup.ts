import { createStore, useStore } from 'zustand';

/** Which Claude session the detail sheet shows, if it is open (05/03, 09/03). */
interface ClaudePopupState {
  isOpen: boolean;
  /** null while open: no session picked yet, the sheet takes the newest. */
  sessionId: string | null;
  /** Opened to show what Claude is asking: closes by itself once that is answered. */
  forQuestion: boolean;
  open(sessionId: string | null, forQuestion?: boolean): void;
  close(): void;
}

export const claudePopupStore = createStore<ClaudePopupState>()((set) => ({
  isOpen: false,
  sessionId: null,
  forQuestion: false,
  open: (sessionId, forQuestion = false) => set({ isOpen: true, sessionId, forQuestion }),
  close: () => set({ isOpen: false, sessionId: null, forQuestion: false }),
}));

export const useClaudePopup = <T>(sel: (s: ClaudePopupState) => T) =>
  useStore(claudePopupStore, sel);
