import { createStore, useStore } from 'zustand';

/** Text a connector sent back in `result.output` (e.g. clipboard → phone, script output). */
interface OutputState {
  text: string | null;
  title: string;
  show(text: string, title?: string): void;
  close(): void;
}

export const outputStore = createStore<OutputState>()((set) => ({
  text: null,
  title: '',
  show: (text, title = 'Output') => set({ text, title }),
  close: () => set({ text: null }),
}));

export const useOutput = <T>(sel: (s: OutputState) => T) => useStore(outputStore, sel);
