import { nanoid } from 'nanoid';
import {
  MAX_PAGES_PER_PROFILE,
  MAX_PROFILES,
  allTiles,
  folderPage,
  mapTiles,
  withFolderPage,
  type Config,
  type Page,
  type Profile,
  type Tile,
} from '@controllerdeck/protocol';
import { fallbackOf, rulesOf } from '../state/rules';
import { MAX_RULES } from './contextRules';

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

/** The tile with a new id, and a new id for the page inside a folder (not for its tiles). */
export function freshId(tile: Tile): Tile {
  const inner = folderPage(tile);
  const next = { ...tile, id: nanoid() };
  return inner ? withFolderPage(next, { ...inner, id: nanoid() }) : next;
}

/**
 * Copy of a page with fresh ids for it and its tiles, inside folders too. `ids` collects old →
 * new page ids.
 */
function clonePage(page: Page, name = page.name, ids?: Map<string, string>): Page {
  const id = nanoid();
  ids?.set(page.id, id);
  return { ...mapTiles(structuredClone(page), freshId), id, name };
}

/** Where a tile leads: a page-link tile, or a button with a "Go to page" action. */
function linkOf(t: Tile): Record<string, unknown> | undefined {
  if (t.type === 'page-link') return t.props;
  return t.action?.connector === 'flow.page' ? t.action.params : undefined;
}

/**
 * Points page links at the copies (used when duplicating a profile): page links via
 * `pages` (old → new page id), profile links via `profiles` (old → new profile id).
 */
function remapLinks(page: Page, pages: Map<string, string>, profiles: Map<string, string>): Page {
  return mapTiles(page, (t) => {
    const link = linkOf(t);
    if (!link) return t;
    const params = { ...link };
    for (const [key, ids] of [
      ['pageId', pages],
      ['profileId', profiles],
    ] as const) {
      const v = params[key];
      if (typeof v === 'string' && ids.has(v)) params[key] = ids.get(v);
    }
    return t.type === 'page-link'
      ? { ...t, props: params }
      : { ...t, action: { ...t.action!, params } };
  });
}

/**
 * Page links (tiles and `flow.page` buttons) whose page or profile no longer exists (deleted
 * in this draft), by tile id → message. The editor marks them and Save stays off until they
 * are fixed: a dangling link would do nothing on the deck.
 */
export function brokenPageLinks(c: Config): Map<string, string> {
  const pages = new Set(c.profiles.flatMap((p) => p.pages.map((g) => g.id)));
  const profiles = new Set(c.profiles.map((p) => p.id));
  const out = new Map<string, string>();
  for (const t of allTiles(c)) {
    const link = linkOf(t);
    if (!link) continue;
    const { pageId, profileId } = link;
    if (typeof pageId === 'string' && !pages.has(pageId)) {
      out.set(t.id, 'it opens a page that was deleted; pick another page');
    } else if (pageId === undefined && typeof profileId === 'string' && !profiles.has(profileId)) {
      out.set(t.id, 'it opens a profile that was deleted; pick another profile');
    }
  }
  return out;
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

/**
 * Rules for deleted pages go with them, and a "Go to page" fallback to one goes back to the
 * default (`back`), so the draft never fails the schema over something the user can't see.
 */
function dropRulesFor(c: Config, gone: ReadonlySet<string>): Config {
  const fb = c.contextFallback;
  const next = {
    ...c,
    contextRules: c.contextRules.filter((r) => !gone.has(r.pageId)),
    profiles: c.profiles.map((p) => {
      if (!p.contextFallback?.pageId || !gone.has(p.contextFallback.pageId)) return p;
      const next = { ...p };
      delete next.contextFallback;
      return next;
    }),
  };
  if (fb?.pageId && gone.has(fb.pageId)) delete next.contextFallback;
  return next;
}

/**
 * Refused for a profile's last page. Context rules for the page are dropped too; buttons
 * that opened it are kept and flagged by `brokenPageLinks` (Save waits until they're fixed).
 */
export function deletePage(c: Config, pageId: string): Config | null {
  const profile = profileOf(c, pageId);
  if (!profile || profile.pages.length <= 1) return null;
  const next = mapProfile(c, profile.id, (p) => ({
    ...p,
    pages: p.pages.filter((g) => g.id !== pageId),
  }));
  return dropRulesFor(next, new Set([pageId]));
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
  const id = nanoid();
  // Links inside the copy to the source profile (or its pages) now open the copy.
  const self = new Map([[profileId, id]]);
  const pages = src.pages
    .map((g) => clonePage(g, g.name, ids))
    .map((g) => remapLinks(g, ids, self));
  // It behaves like the original: same rules and fallback, for its own pages.
  const rules = rulesOf(c, profileId).map((r) => ({ ...r, pageId: ids.get(r.pageId)! }));
  const contextRules = [...c.contextRules, ...rules].slice(0, MAX_RULES);
  const { mode, pageId } = fallbackOf(c, profileId);
  const copy: Profile = {
    id,
    name: uniqueName(
      `${src.name} copy`,
      c.profiles.map((p) => p.name),
    ),
    pages,
    contextFallback: pageId ? { mode, pageId: ids.get(pageId)! } : { mode },
  };
  const i = c.profiles.indexOf(src);
  const profiles = [...c.profiles.slice(0, i + 1), copy, ...c.profiles.slice(i + 1)];
  return { config: { ...c, profiles, contextRules }, profileId: copy.id };
}

/**
 * Refused for the last profile. Deleting the default profile (`activeProfileId`) makes its
 * neighbour the default; a phone showing the deleted profile falls back to the default.
 * Buttons that opened it are flagged by `brokenPageLinks`.
 */
export function deleteProfile(c: Config, profileId: string): Config | null {
  const i = c.profiles.findIndex((p) => p.id === profileId);
  if (i < 0 || c.profiles.length <= 1) return null;
  const gone = new Set(c.profiles[i]!.pages.map((g) => g.id));
  const profiles = c.profiles.filter((p) => p.id !== profileId);
  const activeProfileId =
    c.activeProfileId === profileId ? profiles[Math.max(0, i - 1)]!.id : c.activeProfileId;
  return dropRulesFor({ ...c, profiles, activeProfileId }, gone);
}

/** Makes `profileId` the default profile for devices that haven't picked one. */
export function setActiveProfile(c: Config, profileId: string): Config | null {
  if (!c.profiles.some((p) => p.id === profileId)) return null;
  return { ...c, activeProfileId: profileId };
}
