import { createStore, useStore } from 'zustand';

/** One short line about a press, e.g. why the PC can't do it. It goes away by itself. */
interface NoticeState {
  text: string | null;
  show(text: string): void;
}

const SHOW_MS = 4000;
let timer: number | undefined;

export const noticeStore = createStore<NoticeState>()((set) => ({
  text: null,
  show: (text) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => set({ text: null }), SHOW_MS);
    set({ text });
  },
}));

export const useNotice = () => useStore(noticeStore, (s) => s.text);
