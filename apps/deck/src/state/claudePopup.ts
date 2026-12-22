import { createStore, useStore } from 'zustand';

/** Which Claude session's "needs input" popup is open (tapping a Claude status tile, 05/03). */
interface ClaudePopupState {
  sessionId: string | null;
  open(sessionId: string): void;
  close(): void;
}

export const claudePopupStore = createStore<ClaudePopupState>()((set) => ({
  sessionId: null,
  open: (sessionId) => set({ sessionId }),
  close: () => set({ sessionId: null }),
}));

export const useClaudePopup = <T>(sel: (s: ClaudePopupState) => T) =>
  useStore(claudePopupStore, sel);
