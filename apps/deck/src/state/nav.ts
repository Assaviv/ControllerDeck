import { createStore, useStore } from 'zustand';
import type { Config, Page } from '@controllerdeck/protocol';

/**
 * Which page each profile shows on this device. Local on purpose: two phones can look at
 * different pages. The active profile itself lives in the config (`activeProfileId`).
 */
export interface NavState {
  pageByProfile: Record<string, string>;
  setPage(profileId: string, pageId: string): void;
}

const KEY = 'controllerdeck.pages';

function load(): Record<string, string> {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export const navStore = createStore<NavState>()((set, get) => ({
  pageByProfile: load(),
  setPage(profileId, pageId) {
    const pageByProfile = { ...get().pageByProfile, [profileId]: pageId };
    set({ pageByProfile });
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(pageByProfile));
    } catch {
      // private mode / quota: the page just isn't remembered
    }
  },
}));

export function useNav<T>(sel: (s: NavState) => T): T {
  return useStore(navStore, sel);
}

/** The active profile's pages (empty without a config). */
export function activePages(config: Config | null): Page[] {
  return config?.profiles.find((p) => p.id === config.activeProfileId)?.pages ?? [];
}

/** Index of the page this device shows for the active profile (the first if unknown). */
export function pageIndex(config: Config | null, pageByProfile: Record<string, string>): number {
  if (!config) return 0;
  const id = pageByProfile[config.activeProfileId];
  return Math.max(
    0,
    activePages(config).findIndex((p) => p.id === id),
  );
}

/** The profile that holds page `pageId`, if any. */
export function profileOfPage(config: Config, pageId: string): string | undefined {
  return config.profiles.find((p) => p.pages.some((g) => g.id === pageId))?.id;
}
