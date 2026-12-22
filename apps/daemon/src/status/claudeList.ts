import type { ClaudeState } from '@controllerdeck/protocol';

// Rules for the list of all sessions (09/06): their names, when a silent one is doubted or
// forgotten, and which ones go when there are too many.

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
/** A session that says it works, but was not heard from in this long, is "no news". */
export const SESSION_QUIET_MS = 30 * MIN;
/** Forgotten after this long without an event: Claude Code may have closed without saying so. */
export const ENDED_TTL_MS = 8 * HOUR;
export const SESSION_TTL_MS = 24 * HOUR;

interface Listed {
  /** The state the phone shows. */
  state: ClaudeState;
  heardAt: number;
}

const isOver = (state: ClaudeState) => state === 'done' || state === 'idle' || state === 'error';

/** It may still work (a long command looks the same) or be gone. */
export const isQuiet = (s: Listed, now: number) =>
  (s.state === 'working' || s.state === 'background') && now - s.heardAt >= SESSION_QUIET_MS;

export const isForgotten = (s: Listed, now: number) =>
  now - s.heardAt >= (isOver(s.state) ? ENDED_TTL_MS : SESSION_TTL_MS);

/** At most `max`, in the same order. Turns that are over go first, waiting ones last. */
export function keepMost<T extends Listed>(sessions: T[], max: number, now: number): T[] {
  const worth = (s: T) =>
    isOver(s.state) ? 0 : isQuiet(s, now) ? 1 : s.state === 'needs-input' ? 3 : 2;
  const dropped = new Set(
    [...sessions]
      .sort((a, b) => worth(a) - worth(b) || a.heardAt - b.heardAt)
      .slice(0, Math.max(0, sessions.length - max)),
  );
  return sessions.filter((s) => !dropped.has(s));
}

const graphemes = new Intl.Segmenter();

/**
 * A title in one line of at most `max`, or undefined when there is nothing to see in it. Cut
 * between whole characters. Control characters become spaces; invisible ones, which can turn
 * the text around, are left out (except the two that join letters and emoji).
 */
export function titleText(raw: unknown, max: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const line = raw
    // Far more than is shown, so a huge one costs nothing.
    .slice(0, max * 8)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ')
    .replace(/(?![\u200c\u200d])[\p{Cf}\p{Cs}]/gu, '')
    .trim();
  if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(line)) return undefined;
  if (line.length <= max) return line;
  let cut = '';
  for (const { segment } of graphemes.segment(line)) {
    if (cut.length + segment.length > max - 1) break;
    cut += segment;
  }
  return cut ? `${cut.trimEnd()}…` : undefined;
}
