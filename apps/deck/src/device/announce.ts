import type { ClaudeSession, Tile } from '@controllerdeck/protocol';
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
  screenshot: () => 'Screenshot saved.',
  failed: (label: string) => `${label || 'Action'} failed.`,
  preview: (volume: number) => `Voice volume ${volume}`,
};

/** Every event announced here has a sound, which ends within this. */
const SOUND_MS = 400;
const afterSound = (subject: string, text: string) =>
  voice.say(subject, text, sound.isOn() ? SOUND_MS : 0);

/** The newest Claude session changed state. Working and stopped (Esc) say nothing. */
export function claude({ sessionId, state, project, detail }: ClaudeSession): void {
  const phrase =
    state === 'done'
      ? PHRASES.claudeDone
      : state !== 'needs-input'
        ? undefined
        : detail?.kind === 'permission'
          ? PHRASES.claudePermission
          : detail?.kind === 'question'
            ? PHRASES.claudeQuestion
            : PHRASES.claudeNeedsInput;
  if (phrase) afterSound(`claude:${sessionId}`, phrase(project));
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
