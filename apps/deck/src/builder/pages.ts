import { nanoid } from 'nanoid';
import {
  MAX_PAGES_PER_PROFILE,
  MAX_PROFILES,
  type Config,
  type Page,
  type Profile,
} from '@controllerdeck/protocol';

// Pure page/profile edits on a config (03/06). Each returns a new Config, or null when the
// change is refused (the last page or profile, or a limit).

const mapProfile = (c: Config, id: string, f: (p: Profile) => Profile): Config => ({
  ...c,
  profiles: c.profiles.map((p) => (p.id === id ? f(p) : p)),
});

const profileOf = (c: Config, pageId: string) =>
  c.profiles.find((p) => p.pages.some((g) => g.id === pageId));

export const emptyPage = (name: string): Page => ({
  id: nanoid(),
  name,
  grid: { cols: 4, rows: 6 },
  tiles: [],
});

/** Copy of a page with fresh ids for it and its tiles. `ids` collects old → new page ids. */
function clonePage(page: Page, name = page.name, ids?: Map<string, string>): Page {
  const id = nanoid();
  ids?.set(page.id, id);
  return {
    ...structuredClone(page),
    id,
    name,
    tiles: page.tiles.map((t) => ({ ...structuredClone(t), id: nanoid() })),
  };
}

/** Points `flow.page` buttons at the copied pages (used when duplicating a profile). */
function remapPageLinks(page: Page, ids: Map<string, string>): Page {
  return {
    ...page,
    tiles: page.tiles.map((t) => {
      const target = t.action?.connector === 'flow.page' ? t.action.params.pageId : undefined;
      if (typeof target !== 'string' || !ids.has(target)) return t;
      return {
        ...t,
        action: { ...t.action!, params: { ...t.action!.params, pageId: ids.get(target) } },
      };
    }),
  };
}

function uniqueName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base;
  for (let i = 2; ; i++) if (!taken.includes(`${base} ${i}`)) return `${base} ${i}`;
}

// ---------- Pages ----------

export function addPage(c: Config, profileId: string): { config: Config; pageId: string } | null {
  const profile = c.profiles.find((p) => p.id === profileId);
  if (!profile || profile.pages.length >= MAX_PAGES_PER_PROFILE) return null;
  const page = emptyPage(
    uniqueName(
      'Page',
      profile.pages.map((p) => p.name),
    ),
  );
  const config = mapProfile(c, profileId, (p) => ({ ...p, pages: [...p.pages, page] }));
  return { config, pageId: page.id };
}

export function renamePage(c: Config, pageId: string, name: string): Config | null {
  const n = name.trim();
  const profile = profileOf(c, pageId);
  if (!profile || !n || n.length > 64) return null;
  return mapProfile(c, profile.id, (p) => ({
    ...p,
    pages: p.pages.map((g) => (g.id === pageId ? { ...g, name: n } : g)),
  }));
}

/** Moves a page one place earlier (-1) or later (+1) in its profile. */
export function movePage(c: Config, pageId: string, delta: -1 | 1): Config | null {
  const profile = profileOf(c, pageId);
  if (!profile) return null;
  const i = profile.pages.findIndex((g) => g.id === pageId);
  const j = i + delta;
  if (j < 0 || j >= profile.pages.length) return null;
  const pages = [...profile.pages];
  [pages[i], pages[j]] = [pages[j]!, pages[i]!];
  return mapProfile(c, profile.id, (p) => ({ ...p, pages }));
}

export function duplicatePage(
  c: Config,
  pageId: string,
): { config: Config; pageId: string } | null {
  const profile = profileOf(c, pageId);
  if (!profile || profile.pages.length >= MAX_PAGES_PER_PROFILE) return null;
  const i = profile.pages.findIndex((g) => g.id === pageId);
  const src = profile.pages[i]!;
  const copy = clonePage(
    src,
    uniqueName(
      `${src.name} copy`,
      profile.pages.map((p) => p.name),
    ),
  );
  const pages = [...profile.pages.slice(0, i + 1), copy, ...profile.pages.slice(i + 1)];
  return { config: mapProfile(c, profile.id, (p) => ({ ...p, pages })), pageId: copy.id };
}

/** Refused for a profile's last page. Context rules for the page are dropped too. */
export function deletePage(c: Config, pageId: string): Config | null {
  const profile = profileOf(c, pageId);
  if (!profile || profile.pages.length <= 1) return null;
  const next = mapProfile(c, profile.id, (p) => ({
    ...p,
    pages: p.pages.filter((g) => g.id !== pageId),
  }));
  return { ...next, contextRules: c.contextRules.filter((r) => r.pageId !== pageId) };
}

// ---------- Profiles ----------

export function addProfile(c: Config): { config: Config; profileId: string } | null {
  if (c.profiles.length >= MAX_PROFILES) return null;
  const profile: Profile = {
    id: nanoid(),
    name: uniqueName(
      'Profile',
      c.profiles.map((p) => p.name),
    ),
    pages: [emptyPage('Main')],
  };
  return { config: { ...c, profiles: [...c.profiles, profile] }, profileId: profile.id };
}

export function renameProfile(c: Config, profileId: string, name: string): Config | null {
  const n = name.trim();
  if (!n || n.length > 64 || !c.profiles.some((p) => p.id === profileId)) return null;
  return mapProfile(c, profileId, (p) => ({ ...p, name: n }));
}

export function duplicateProfile(
  c: Config,
  profileId: string,
): { config: Config; profileId: string } | null {
  const src = c.profiles.find((p) => p.id === profileId);
  if (!src || c.profiles.length >= MAX_PROFILES) return null;
  const ids = new Map<string, string>();
  const pages = src.pages.map((g) => clonePage(g, g.name, ids)).map((g) => remapPageLinks(g, ids));
  const copy: Profile = {
    id: nanoid(),
    name: uniqueName(
      `${src.name} copy`,
      c.profiles.map((p) => p.name),
    ),
    pages,
  };
  const i = c.profiles.indexOf(src);
  const profiles = [...c.profiles.slice(0, i + 1), copy, ...c.profiles.slice(i + 1)];
  return { config: { ...c, profiles }, profileId: copy.id };
}

/** Refused for the last profile. Deleting the active one activates its neighbour. */
export function deleteProfile(c: Config, profileId: string): Config | null {
  const i = c.profiles.findIndex((p) => p.id === profileId);
  if (i < 0 || c.profiles.length <= 1) return null;
  const gone = new Set(c.profiles[i]!.pages.map((g) => g.id));
  const profiles = c.profiles.filter((p) => p.id !== profileId);
  const activeProfileId =
    c.activeProfileId === profileId ? profiles[Math.max(0, i - 1)]!.id : c.activeProfileId;
  return {
    ...c,
    profiles,
    activeProfileId,
    contextRules: c.contextRules.filter((r) => !gone.has(r.pageId)),
  };
}

export function setActiveProfile(c: Config, profileId: string): Config | null {
  if (!c.profiles.some((p) => p.id === profileId)) return null;
  return { ...c, activeProfileId: profileId };
}
