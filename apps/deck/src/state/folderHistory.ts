import { useEffect, useRef } from 'react';
import { navStore } from './nav';

// Android's Back closes the open folder instead of leaving the app: each open level has one
// browser history entry `{folder: level}`. Closing a folder any other way (the back tile, a
// page switch, the folder deleted on the PC) takes its entry away again.

const levelOf = (state: unknown): number => {
  const level = (state as { folder?: unknown } | null)?.folder;
  return typeof level === 'number' ? level : 0;
};

/** Keeps the history in step with `depth`, the number of folders open right now. */
export function useFolderHistory(depth: number) {
  /** The level of the history entry we are on (a reload keeps the entry). */
  const at = useRef<number | null>(null);

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const level = levelOf(e.state);
      at.current = level;
      const { folders, setFolders } = navStore.getState();
      if (level < folders.length) setFolders(folders.slice(0, level));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    at.current ??= levelOf(history.state);
    if (depth < at.current) history.go(depth - at.current);
    else while (at.current < depth) history.pushState({ folder: ++at.current }, '');
    at.current = depth;
  }, [depth]);
}
