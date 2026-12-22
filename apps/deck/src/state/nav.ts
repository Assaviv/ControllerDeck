import { createStore, useStore, type StoreApi } from 'zustand';
import {
  folderPage,
  type Config,
  type Page,
  type Profile,
  type Tile,
} from '@controllerdeck/protocol';
import type { ConfigState } from './config';

/**
 * What this device shows: its own profile and, per profile, its own page. Local on purpose
 * (localStorage): two phones can look at different profiles and pages, and switching never
 * writes the config on the PC. `config.activeProfileId` is only the default for a device
 * that hasn't picked a profile yet.
 */
export interface NavState {
  /** The profile this device shows; null = not picked yet (the config's default). */
  profileId: string | null;
  pageByProfile: Record<string, string>;
  /**
   * Folders open on the shown page (05/06), outermost first, by tile id. Not remembered across
   * reloads; every page or profile switch, whoever makes it, closes them. Read it through
   * `openFolders`: a folder may have been deleted meanwhile.
   */
  folders: string[];
  setFolders(ids: string[]): void;
  /** Show `pageId` of `profileId` (switches the profile too). */
  setPage(profileId: string, pageId: string): void;
  /** Show `profileId` on the page this device last showed there. */
  setProfile(profileId: string): void;
  /** Puts back a snapshot (`{profileId, pageByProfile}`), e.g. after discarding an edit. */
  restore(snap: NavView): void;
}

/** The data part of NavState (what the helpers below need). */
export type NavView = Pick<NavState, 'profileId' | 'pageByProfile'> & { folders?: string[] };

const PAGES_KEY = 'controllerdeck.pages';
const PROFILE_KEY = 'controllerdeck.profile';

function loadPages(): Record<string, string> {
  try {
    const raw = globalThis.localStorage?.getItem(PAGES_KEY);
    const v: unknown = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function loadProfile(): string | null {
  try {
    return globalThis.localStorage?.getItem(PROFILE_KEY) || null;
  } catch {
    return null;
  }
}

function persist(v: NavView) {
  try {
    globalThis.localStorage?.setItem(PAGES_KEY, JSON.stringify(v.pageByProfile));
    if (v.profileId) globalThis.localStorage?.setItem(PROFILE_KEY, v.profileId);
    else globalThis.localStorage?.removeItem(PROFILE_KEY);
  } catch {
    // private mode / quota: the choice just isn't remembered
  }
}

/** A nav store; `initial` for tests (the app's instance loads from localStorage). */
export function createNavStore(initial?: Partial<NavView>) {
  return createStore<NavState>()((set, get) => {
    const put = (v: NavView) => {
      set({ ...v, folders: v.folders ?? [] });
      persist(v);
    };
    return {
      profileId: initial?.profileId ?? null,
      pageByProfile: initial?.pageByProfile ?? {},
      folders: initial?.folders ?? [],
      setFolders: (folders) => set({ folders }),
      setPage(profileId, pageId) {
        put({ profileId, pageByProfile: { ...get().pageByProfile, [profileId]: pageId } });
      },
      setProfile(profileId) {
        put({ profileId, pageByProfile: get().pageByProfile });
      },
      restore(snap) {
        put({
          profileId: snap.profileId,
          pageByProfile: { ...snap.pageByProfile },
          folders: snap.folders,
        });
      },
    };
  });
}

export const navStore = createNavStore({ profileId: loadProfile(), pageByProfile: loadPages() });

export function useNav<T>(sel: (s: NavState) => T): T {
  return useStore(navStore, sel);
}

/**
 * The profile this device shows: its own pick if it still exists, else the config's
 * default (`activeProfileId`), else the first profile (a deleted profile falls back).
 */
export function viewedProfile(config: Config | null, nav: NavView): Profile | undefined {
  if (!config) return undefined;
  const find = (id: string | null) => (id ? config.profiles.find((p) => p.id === id) : undefined);
  return find(nav.profileId) ?? find(config.activeProfileId) ?? config.profiles[0];
}

/** The shown profile's pages (empty without a config). */
export function activePages(config: Config | null, nav: NavView): Page[] {
  return viewedProfile(config, nav)?.pages ?? [];
}

/** Index of the page this device shows in its profile (the first if unknown). */
export function pageIndex(config: Config | null, nav: NavView): number {
  const profile = viewedProfile(config, nav);
  if (!profile) return 0;
  const id = nav.pageByProfile[profile.id];
  return Math.max(
    0,
    profile.pages.findIndex((p) => p.id === id),
  );
}

/** The page this device shows (the draft's while editing). */
export function shownPage(config: Config | null, nav: NavView): Page | undefined {
  return activePages(config, nav)[pageIndex(config, nav)];
}

/**
 * The folder tiles open on `page`, outermost first. Stops at the first one that isn't there
 * (deleted on the PC, or on another page), so what is left of the way in stays open.
 */
export function openFolders(page: Page | undefined, ids: readonly string[]): Tile[] {
  const out: Tile[] = [];
  let at = page;
  for (const id of ids) {
    const tile = at?.tiles.find((t) => t.id === id);
    at = tile && folderPage(tile);
    if (!tile || !at) break;
    out.push(tile);
  }
  return out;
}

export const folderName = (tile: Tile) => tile.label || 'Folder';

/** The profile that holds page `pageId`, if any. */
export function profileOfPage(config: Config, pageId: string): string | undefined {
  return config.profiles.find((p) => p.pages.some((g) => g.id === pageId))?.id;
}

/**
 * Edit mode navigates the draft (new pages, new profiles). When the draft is dropped
 * without saving (Discard, or Reload after "changed elsewhere"), this puts back the page
 * and profile shown before editing, so the deck doesn't point at a page that never got
 * saved. A save keeps what the editor showed.
 */
export function followEditSessions(config: StoreApi<ConfigState>, nav: StoreApi<NavState>) {
  let before: NavView | null = null;
  return config.subscribe((s, prev) => {
    if (s.draft && !prev.draft) {
      const { profileId, pageByProfile, folders } = nav.getState();
      before = { profileId, pageByProfile: { ...pageByProfile }, folders };
    } else if (!s.draft && prev.draft) {
      // `config.ok` ends a save while `savingRev` is still set; Discard / Reload don't.
      if (prev.savingRev === null && before) nav.getState().restore(before);
      before = null;
    }
  });
}
