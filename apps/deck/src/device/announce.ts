import type { ClaudeSession, Tile } from '@controllerdeck/protocol';
import type { LimitAlert } from '../state/claudeLimits';
import { spokenLimit } from '../ui/claudeText';
import * as sound from './sound';
import * as voice from './voice';

// What the phone says out loud, and when. Others in the room hear it: only the event, a
// session's title or project, and the tile's label, never a command, path, question, message or
// error text.

/** The end of a sentence about a session: " in Deck." or ": Fix login bug." */
const inProject = (project: string) => (project ? ` in ${project}.` : '.');
const titled = (title: string) => `: ${title.replace(/[\s.…]+$/u, '')}.`;

/** The voices are English: they skip or spell out a title in another script. */
const isSayable = (title: string) => !/[^\P{L}\p{Script=Latin}]/u.test(title);

const PHRASES = {
  claudeDone: (where: string) => `Claude is done${where}`,
  claudePermission: (where: string) => `Claude needs your permission${where}`,
  claudeQuestion: (where: string) => `Claude has a question${where}`,
  claudeNeedsInput: (where: string) => `Claude needs your input${where}`,
  claudeError: (where: string) => `Claude stopped with an error${where}`,
  claudeLimit: () => 'Claude stopped. The plan limit is reached.',
  more: (n: number) => `And ${n} more.`,
  screenshot: () => 'Screenshot saved.',
  failed: (label: string) => `${label || 'Action'} failed.`,
  preview: (volume: number) => `Voice volume ${volume}`,
};

/** Every event announced here has a sound, which ends within this. */
const SOUND_MS = 400;
const afterSound = (subject: string, text: string) =>
  voice.say(subject, text, sound.isOn() ? SOUND_MS : 0);

function claudePhrase(s: ClaudeSession, sayTitle: boolean): string | undefined {
  const { state, title, detail, error } = s;
  const where = sayTitle && title && isSayable(title) ? titled(title) : inProject(s.project);
  if (state === 'done') return PHRASES.claudeDone(where);
  if (state === 'error')
    return error === 'rate_limit' ? PHRASES.claudeLimit() : PHRASES.claudeError(where);
  if (state !== 'needs-input') return undefined;
  if (detail?.kind === 'permission') return PHRASES.claudePermission(where);
  if (detail?.kind === 'question') return PHRASES.claudeQuestion(where);
  return PHRASES.claudeNeedsInput(where);
}

/** A reached plan limit stops every session with the same sentence, so it is one subject. */
const claudeSubject = (s: ClaudeSession) =>
  s.state === 'error' && s.error === 'rate_limit' ? 'claude:limit' : `claude:${s.sessionId}`;

/** Sessions that change within this of the first one are one group. */
export const GROUP_MS = 1000;
/** A group's sentences; the rest is only counted. */
const MAX_SAID = 2;
/** Changed sessions by subject with their sentence, until the sound has ended. */
const changed = new Map<string, { waits: boolean; text: string }>();
let group = { startedAt: -Infinity, said: 0, more: 0 };
let timer: number | undefined;

function sayClaude(): void {
  timer = undefined;
  const sessions = [...changed].sort(([, a], [, b]) => Number(b.waits) - Number(a.waits));
  changed.clear();
  const more = group.more;
  for (const [subject, { text }] of sessions) {
    if (group.said < MAX_SAID) {
      group.said++;
      voice.say(subject, text);
    } else group.more++;
  }
  if (group.more > more) voice.say('claude:more', PHRASES.more(group.more));
}

/** A Claude session changed to done, needs-input or error: said once the sound has ended. */
export function claude(s: ClaudeSession, sayTitle: boolean): void {
  const text = claudePhrase(s, sayTitle);
  if (!text) return;
  const now = performance.now();
  if (now - group.startedAt >= GROUP_MS) group = { startedAt: now, said: 0, more: 0 };
  changed.set(claudeSubject(s), { waits: s.state === 'needs-input', text });
  timer ??= window.setTimeout(sayClaude, sound.isOn() ? SOUND_MS : 0);
}

/** `s` is no longer in this state: what hasn't been said about it yet is dropped. */
export function forgetClaude(s: ClaudeSession): void {
  changed.delete(claudeSubject(s));
  voice.drop(claudeSubject(s));
}

/** Plan limits that reached a threshold or have reset, in one go. */
export function claudeLimits(alerts: readonly LimitAlert[]): void {
  const text = alerts.map(({ limit, event }) => {
    const name = spokenLimit(limit);
    return event === 'reset'
      ? `The ${name} has reset.`
      : `${name[0]!.toUpperCase()}${name.slice(1)} at ${event} percent.`;
  });
  afterSound('claude.usage', text.join(' '));
}

/** A tile's action `connector` finished. Successes are silent, except a screenshot. */
export function result(tile: Tile, connector: string, ok: boolean): void {
  const subject = `tile:${tile.id}`;
  if (!ok) afterSound(subject, PHRASES.failed(tile.label?.trim() ?? ''));
  else if (connector === 'system.screenshot') afterSound(subject, PHRASES.screenshot());
}

/** "Voice volume N" when a voice setting is changed; nothing at 0. */
export const preview = (volume: number, voiceURI?: string): void =>
  voice.preview(PHRASES.preview(volume), volume, voiceURI);
