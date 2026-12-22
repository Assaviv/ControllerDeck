import { createStore, useStore } from 'zustand';

/** Whether the list of every Claude session is open (09/06): the tile's "+2 more". */
interface ClaudeListState {
  isOpen: boolean;
  open(): void;
  close(): void;
}

export const claudeListStore = createStore<ClaudeListState>()((set) => ({
  isOpen: false,
  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false }),
}));

export const useClaudeList = <T>(sel: (s: ClaudeListState) => T) => useStore(claudeListStore, sel);
