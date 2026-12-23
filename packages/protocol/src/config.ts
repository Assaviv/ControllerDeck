import { z } from 'zod';
import { ConnectorId, Id } from './ids.js';
import { MAX_FOLDER_DEPTH, folderPage } from './folders.js';
import { TILE_TYPES, TILE_TYPE_IDS, isTileType } from './tiles.js';

// The config document stored on the PC (`~/.config/controllerdeck/config.json`).
// Structure: profiles[] → pages[] → tiles[], and a folder tile holds a page of its own
// (folders.ts has the helpers that walk all of them). Every id is unique across the whole config,
// so the daemon can resolve `invoke{tileId}` without knowing which page it is on.

export const GRID_LIMITS = { minCols: 2, maxCols: 8, minRows: 2, maxRows: 12 } as const;
export const MAX_PROFILES = 32;
export const MAX_PAGES_PER_PROFILE = 32;

const Name = z.string().trim().min(1).max(64);

export const TileAction = z.strictObject({
  connector: ConnectorId,
  params: z.record(z.string(), z.unknown()).default({}),
});

export const TilePos = z.strictObject({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  w: z.number().int().min(1),
  h: z.number().int().min(1),
});

export const Grid = z.strictObject({
  cols: z.number().int().min(GRID_LIMITS.minCols).max(GRID_LIMITS.maxCols),
  rows: z.number().int().min(GRID_LIMITS.minRows).max(GRID_LIMITS.maxRows),
});

/** `folder`: the props schema of a folder tile here, or null where folders may not go. */
function tileSchema(folder: z.ZodType | null) {
  return (
    z
      .strictObject({
        id: Id,
        /**
         * Tile add-on type (`TILE_TYPES` in tiles.ts), e.g. `button`. A plain string here so the
         * TS type stays open for the deck's registry; the refinement below rejects unknown types.
         */
        type: z
          .string()
          .min(1)
          .max(32)
          .regex(/^[a-z][a-z0-9-]*$/),
        pos: TilePos,
        label: z.string().max(64).optional(),
        icon: z.string().max(64).optional(),
        color: z.string().max(32).optional(),
        props: z.record(z.string(), z.unknown()).default({}),
        action: TileAction.optional(),
      })
      // `props` by `type`: checked here (not only in Config) so any tile parse gets it, and the
      // issue path points at the field (`…tiles.3.props.source`).
      .superRefine((tile, ctx) => {
        if (!isTileType(tile.type)) {
          ctx.addIssue({
            code: 'custom',
            path: ['type'],
            message: `Unknown tile type ${tile.type}`,
          });
          return;
        }
        const isFolder = tile.type === 'folder';
        if (isFolder && !folder) {
          tile.props = {};
          ctx.addIssue({
            code: 'custom',
            path: ['type'],
            message: `Folders can be nested at most ${MAX_FOLDER_DEPTH} deep`,
          });
          return;
        }
        const schema = isFolder && folder ? folder : TILE_TYPES[tile.type].propsSchema;
        const r = schema.safeParse(tile.props);
        // Keep the parsed page (defaults filled in). A refused one is emptied: the refinements of
        // the whole config still run after this and must never walk unchecked input.
        if (isFolder) tile.props = r.success ? (r.data as Record<string, unknown>) : {};
        for (const issue of r.error?.issues ?? []) {
          ctx.addIssue({ code: 'custom', path: ['props', ...issue.path], message: issue.message });
        }
      })
  );
}

function pageSchema(tile: ReturnType<typeof tileSchema>) {
  return z
    .strictObject({
      id: Id,
      name: Name,
      grid: Grid,
      tiles: z.array(tile).max(GRID_LIMITS.maxCols * GRID_LIMITS.maxRows),
    })
    .superRefine((page, ctx) => {
      const { cols, rows } = page.grid;
      const occupied = new Map<number, string>();
      page.tiles.forEach((tile, i) => {
        const { x, y, w, h } = tile.pos;
        if (x + w > cols || y + h > rows) {
          ctx.addIssue({
            code: 'custom',
            path: ['tiles', i, 'pos'],
            message: `Tile ${tile.id} is outside the ${cols}×${rows} grid`,
          });
          return;
        }
        for (let cy = y; cy < y + h; cy++) {
          for (let cx = x; cx < x + w; cx++) {
            const cell = cy * cols + cx;
            const other = occupied.get(cell);
            if (other !== undefined) {
              ctx.addIssue({
                code: 'custom',
                path: ['tiles', i, 'pos'],
                message: `Tile ${tile.id} overlaps tile ${other}`,
              });
              return;
            }
            occupied.set(cell, tile.id);
          }
        }
      });
    });
}

// One schema per folder level, built from the deepest up, instead of a recursive one: input
// nested without end is refused at the limit and never recursed into.
let nested = tileSchema(null);
for (let level = 0; level < MAX_FOLDER_DEPTH; level++) {
  nested = tileSchema(z.strictObject({ page: pageSchema(nested) }));
}
export const Tile = nested;
export const Page = pageSchema(Tile);

/**
 * What the deck does when focus moves to a window no rule matches (rules always win):
 * `back` returns to the page shown before a rule switched it (the default, also when the
 * field is absent), `page` shows `pageId`, `stay` leaves the page alone.
 */
export const ContextFallback = z.strictObject({
  mode: z.enum(['back', 'page', 'stay']),
  pageId: Id.optional(),
});

export const Profile = z.strictObject({
  id: Id,
  name: Name,
  pages: z.array(Page).min(1).max(MAX_PAGES_PER_PROFILE),
  /** This profile's own fallback; absent = `Config.contextFallback`. */
  contextFallback: ContextFallback.optional(),
});

/** Is there a repeat (`*`, `+`, `{n,}`, `{n,m}` with m > 1) starting at `src[i]`? */
function repeatAt(src: string, i: number): boolean {
  const c = src[i];
  if (c === '*' || c === '+') return true;
  if (c !== '{') return false;
  const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(i));
  if (!m) return false;
  if (m[2] === undefined) return Number(m[1]) > 1;
  return m[3] === '' || Number(m[3]) > 1;
}

/**
 * Why a title pattern is refused, or undefined when it is fine. Besides not compiling, the
 * obviously catastrophic shapes are refused: a repeated group that itself contains a repeat
 * (`(a+)+`, `(x*)*`, `(.*)*`, `(?:ab+){2,}`) and back-references. They can take seconds or
 * more on a long title, and the deck matches on every focus change (the deck also only
 * matches a title's first 256 characters). Not a full ReDoS proof; it catches the classics.
 */
export function titleRegexProblem(src: string): string | undefined {
  try {
    new RegExp(src, 'i');
  } catch {
    return 'The title pattern is not a valid regular expression';
  }
  // One entry per open group: does it contain a repeat?
  const groups: boolean[] = [];
  let inClass = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') {
      const n = src[i + 1] ?? '';
      if (!inClass && (/[1-9]/.test(n) || n === 'k')) {
        return 'Back-references (like \\1) are not allowed in a title pattern';
      }
      i++; // the escaped character is a literal (or a class like \d)
      if (!inClass && groups.length && repeatAt(src, i + 1)) groups[groups.length - 1] = true;
      continue;
    }
    if (inClass) {
      if (c === ']') {
        inClass = false;
        if (groups.length && repeatAt(src, i + 1)) groups[groups.length - 1] = true;
      }
      continue;
    }
    if (c === '[') inClass = true;
    else if (c === '(') groups.push(false);
    else if (c === ')') {
      const inner = groups.pop() ?? false;
      const repeated = repeatAt(src, i + 1);
      if (inner && repeated) {
        return 'Nested repeats like (a+)+ can freeze the deck; simplify the title pattern';
      }
      if (groups.length && (inner || repeated)) groups[groups.length - 1] = true;
    } else if (groups.length && c !== '?' && repeatAt(src, i + 1)) {
      groups[groups.length - 1] = true;
    }
  }
  return undefined;
}

/**
 * "When this window is focused, show page X" (evaluated on the deck, first match wins). A rule
 * counts only while the deck shows the profile that has its page.
 * `wmClass` also matches the app id without `.desktop`, case-insensitively; with both
 * fields, both must match.
 */
export const ContextRule = z.strictObject({
  match: z
    .strictObject({
      wmClass: z.string().min(1).max(128).optional(),
      titleRegex: z
        .string()
        .min(1)
        .max(256)
        .superRefine((src, ctx) => {
          const problem = titleRegexProblem(src);
          if (problem) ctx.addIssue({ code: 'custom', message: problem });
        })
        .optional(),
    })
    .refine((m) => m.wmClass !== undefined || m.titleRegex !== undefined, {
      message: 'A rule needs wmClass or titleRegex',
    }),
  pageId: Id,
});

/**
 * The terminals ControllerDeck can open, in the order they are looked for. A setting is one of
 * these names, never a path: a phone can change it.
 */
export const TERMINALS = [
  'ptyxis',
  'gnome-terminal',
  'kgx',
  'konsole',
  'alacritty',
  'kitty',
  'foot',
  'ghostty',
  'xterm',
] as const;
export const TerminalName = z.enum(TERMINALS);

/**
 * The screen lockers ControllerDeck can start on a desktop that has none of its own (Sway,
 * Hyprland), in the order they are looked for. Like a terminal: a name, never a path or a command.
 */
export const LOCKERS = ['swaylock', 'hyprlock'] as const;
export const LockerName = z.enum(LOCKERS);

/** Config-wide settings (synced to every device; per-device ones live on the phone). */
export const ConfigSettings = z.strictObject({
  /**
   * Tile types offered in the add-tile sheet; tiles of other types show as disabled.
   * Absent: each type's `defaultEnabled` (see `enabledTileTypes`).
   */
  enabledAddons: z.array(z.enum(TILE_TYPE_IDS)).max(64).optional(),
  /** The PC accepts connections over Bluetooth (06/02). Absent = off. */
  bluetooth: z.boolean().optional(),
  /** The terminal to open (07/02). Absent, or not installed: the first one found. */
  terminal: TerminalName.optional(),
  /** The screen locker to start (07/04). Absent, or not installed: the first one found. */
  locker: LockerName.optional(),
});

export const Config = z
  .strictObject({
    version: z.literal(1),
    rev: z.number().int().min(0),
    activeProfileId: Id,
    profiles: z.array(Profile).min(1).max(MAX_PROFILES),
    contextRules: z.array(ContextRule).max(256).default([]),
    contextFallback: ContextFallback.optional(),
    settings: ConfigSettings.default({}),
  })
  .superRefine((config, ctx) => {
    const seen = new Set<string>();
    const pageIds = new Set<string>();
    const dup = (id: string, path: (string | number)[]) => {
      if (seen.has(id)) ctx.addIssue({ code: 'custom', path, message: `Duplicate id ${id}` });
      seen.add(id);
    };
    const dupPage = (page: Page, path: (string | number)[]) => {
      dup(page.id, [...path, 'id']);
      page.tiles.forEach((tile, t) => {
        dup(tile.id, [...path, 'tiles', t, 'id']);
        const inner = folderPage(tile);
        if (inner) dupPage(inner, [...path, 'tiles', t, 'props', 'page']);
      });
    };
    config.profiles.forEach((profile, p) => {
      dup(profile.id, ['profiles', p, 'id']);
      const own = profile.contextFallback;
      if (own?.mode === 'page' && !profile.pages.some((g) => g.id === own.pageId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['profiles', p, 'contextFallback', 'pageId'],
          message: own.pageId ? `Unknown page ${own.pageId}` : 'Pick a page',
        });
      }
      profile.pages.forEach((page, g) => {
        // Rules may only point at top-level pages, never at a folder's.
        pageIds.add(page.id);
        dupPage(page, ['profiles', p, 'pages', g]);
      });
    });
    if (!config.profiles.some((p) => p.id === config.activeProfileId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['activeProfileId'],
        message: 'activeProfileId does not match any profile',
      });
    }
    config.contextRules.forEach((rule, i) => {
      if (!pageIds.has(rule.pageId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['contextRules', i, 'pageId'],
          message: `Unknown page ${rule.pageId}`,
        });
      }
    });
    const fallback = config.contextFallback;
    if (fallback?.mode === 'page' && !(fallback.pageId && pageIds.has(fallback.pageId))) {
      ctx.addIssue({
        code: 'custom',
        path: ['contextFallback', 'pageId'],
        message: fallback.pageId ? `Unknown page ${fallback.pageId}` : 'Pick a page',
      });
    }
  });

export type TileAction = z.infer<typeof TileAction>;
export type TilePos = z.infer<typeof TilePos>;
export type Tile = z.infer<typeof Tile>;
export type Grid = z.infer<typeof Grid>;
export type Page = z.infer<typeof Page>;
export type Profile = z.infer<typeof Profile>;
export type ContextRule = z.infer<typeof ContextRule>;
export type ContextFallback = z.infer<typeof ContextFallback>;
export type TerminalName = z.infer<typeof TerminalName>;
export type LockerName = z.infer<typeof LockerName>;
export type ConfigSettings = z.infer<typeof ConfigSettings>;
export type Config = z.infer<typeof Config>;
