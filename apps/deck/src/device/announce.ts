import type { ClaudeSession, Tile } from '@controllerdeck/protocol';
import type { LimitAlert } from '../state/claudeLimits';
import { spokenLimit } from '../ui/claudeText';
import * as sound from './sound';
import * as voice from './voice';

// What the phone says out loud, and when. Others in the room hear it: only the event, the
// project name and the tile's label, never a command, path, question, message or error text.

const inProject = (project: string) => (project ? ` in ${project}.` : '.');

const PHRASES = {
  claudeDone: (project: string) => `Claude is done${inProject(project)}`,
  claudePermission: (project: string) => `Claude needs your permission${inProject(project)}`,
  claudeQuestion: (project: string) => `Claude has a question${inProject(project)}`,
  claudeNeedsInput: (project: string) => `Claude needs your input${inProject(project)}`,
  claudeError: (project: string) => `Claude stopped with an error${inProject(project)}`,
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

function claudePhrase({ state, project, detail, error }: ClaudeSession): string | undefined {
  if (state === 'done') return PHRASES.claudeDone(project);
  if (state === 'error')
    return error === 'rate_limit' ? PHRASES.claudeLimit() : PHRASES.claudeError(project);
  if (state !== 'needs-input') return undefined;
  if (detail?.kind === 'permission') return PHRASES.claudePermission(project);
  if (detail?.kind === 'question') return PHRASES.claudeQuestion(project);
  return PHRASES.claudeNeedsInput(project);
}

/** A reached plan limit stops every session with the same sentence, so it is one subject. */
const claudeSubject = (s: ClaudeSession) =>
  s.state === 'error' && s.error === 'rate_limit' ? 'claude:limit' : `claude:${s.sessionId}`;

/** Sessions that change within this of the first one are one group. */
export const GROUP_MS = 1000;
/** A group's sentences; the rest is only counted. */
const MAX_SAID = 2;
/** Changed sessions by subject, until the sound has ended. */
const changed = new Map<string, ClaudeSession>();
let group = { startedAt: -Infinity, said: 0, more: 0 };
let timer: number | undefined;

function sayClaude(): void {
  timer = undefined;
  const waiting = (s: ClaudeSession) => Number(s.state === 'needs-input');
  const sessions = [...changed].sort(([, a], [, b]) => waiting(b) - waiting(a));
  changed.clear();
  const more = group.more;
  for (const [subject, s] of sessions) {
    if (group.said < MAX_SAID) {
      group.said++;
      voice.say(subject, claudePhrase(s)!);
    } else group.more++;
  }
  if (group.more > more) voice.say('claude:more', PHRASES.more(group.more));
}

/** A Claude session changed to done, needs-input or error: said once the sound has ended. */
export function claude(s: ClaudeSession): void {
  if (!claudePhrase(s)) return;
  const now = performance.now();
  if (now - group.startedAt >= GROUP_MS) group = { startedAt: now, said: 0, more: 0 };
  changed.set(claudeSubject(s), s);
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
