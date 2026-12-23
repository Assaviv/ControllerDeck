import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeValue, MAX_CLAUDE_SESSIONS } from '@controllerdeck/protocol';
import { buildServer } from '../server.js';
import { ClaudeStatus, type ClaudeHookBody } from './claude.js';
import { ENDED_TTL_MS, SESSION_QUIET_MS, SESSION_TTL_MS, titleText } from './claudeList.js';

// The list of all sessions (09/06), with made-up titles.

const MIN = 60_000;
let now: number;
let dir: string;
let c: ClaudeStatus;
beforeEach(async () => {
  now = 1_000_000;
  dir = await mkdtemp(join(tmpdir(), 'cd-list-'));
  await mkdir(join(dir, 'p'));
  c = new ClaudeStatus(() => now, { projectsDir: dir });
});
afterEach(() => rm(dir, { recursive: true }));

/** One event of session `id`, a second after the last one. */
const send = (id: string, hook_event_name: string, extra: Partial<ClaudeHookBody> = {}) => {
  now += 1000;
  c.handle({ hook_event_name, session_id: id, cwd: '/home/me/Deck', ...extra });
  expect(ClaudeValue.safeParse(c.value()).error).toBeUndefined();
  return now;
};
const get = (id: string) => c.value().sessions.find((s) => s.sessionId === id);
const ids = () => c.value().sessions.map((s) => s.sessionId);
const ask = { tool_name: 'Bash', tool_input: { command: 'ls' } };

describe('times', () => {
  it('`since` moves with the state only, `at` with every event, `startedAt` never', () => {
    const start = send('a', 'UserPromptSubmit');
    const read = send('a', 'PostToolUse', { tool_name: 'Read' });
    expect(get('a')).toMatchObject({ startedAt: start, since: start, at: read });
    const asked = send('a', 'PermissionRequest', ask);
    // The reminder about the same request doesn't restart the wait.
    const again = send('a', 'Notification', { notification_type: 'permission_prompt' });
    expect(get('a')).toMatchObject({ startedAt: start, since: asked, at: again });
    const back = send('a', 'PostToolUse', ask);
    expect(get('a')).toMatchObject({ state: 'working', startedAt: start, since: back });
  });

  it("follows a subagent's request, which goes over the session's own state", () => {
    send('a', 'UserPromptSubmit');
    const agent = { agent_id: 'x', agent_type: 'Explore', ...ask };
    const asked = send('a', 'PermissionRequest', agent);
    expect(get('a')).toMatchObject({ state: 'needs-input', since: asked });
    const back = send('a', 'PostToolUse', agent);
    expect(get('a')).toMatchObject({ state: 'working', since: back });
  });

  it('a waiting session keeps its state and its clock while another one works', () => {
    send('a', 'UserPromptSubmit');
    const asked = send('a', 'PermissionRequest', ask);
    send('b', 'UserPromptSubmit');
    send('b', 'PreToolUse', { tool_name: 'Read' });
    expect(ids()).toEqual(['b', 'a']); // the Claude tile still shows the newest
    expect(get('a')).toMatchObject({ state: 'needs-input', since: asked });
  });
});

describe('titles', () => {
  const aiTitle = (t: unknown) => JSON.stringify({ type: 'ai-title', aiTitle: t, sessionId: 'a' });
  const transcript = () => join(dir, 'p', 'a.jsonl');
  const prompt = (transcript_path = transcript()) =>
    send('a', 'UserPromptSubmit', { transcript_path });
  const settled = () => new Promise((r) => setTimeout(r, 40));

  it('from neither: the project', async () => {
    prompt();
    await settled();
    expect(get('a')!.title).toBe('Deck');
  });

  it('from the transcript, the last one, but only after the hook was answered', async () => {
    await writeFile(transcript(), `${aiTitle('Old name')}\n${aiTitle('Fix login bug')}\n`);
    prompt();
    expect(get('a')!.title).toBe('Deck');
    await vi.waitFor(() => expect(get('a')!.title).toBe('Fix login bug'));
  });

  it('is read at Stop too, and kept when the file or its format is gone', async () => {
    prompt();
    await writeFile(transcript(), `${aiTitle('Fix login bug')}\n`);
    now += 5000;
    send('a', 'Stop', { transcript_path: transcript() });
    await vi.waitFor(() => expect(get('a')!.title).toBe('Fix login bug'));
    for (const text of [undefined, '{"type":"ai-title","name":"x"}\n', `${aiTitle(7)}\n`]) {
      if (text === undefined) await rm(transcript());
      else await writeFile(transcript(), text);
      now += 5000;
      prompt();
      await settled();
      expect(get('a')!.title).toBe('Fix login bug');
    }
  });

  it('skips a half line at the end, and one inside a message', async () => {
    const quoted = JSON.stringify({ type: 'user', message: { content: aiTitle('Quoted') } });
    await writeFile(
      transcript(),
      `${aiTitle('Whole')}\n${quoted}\n${aiTitle('Half').slice(0, 30)}`,
    );
    prompt();
    await vi.waitFor(() => expect(get('a')!.title).toBe('Whole'));
  });

  it('a file outside the projects folder is refused', async () => {
    const outside = `${dir}-other.jsonl`;
    await writeFile(outside, `${aiTitle('Outside')}\n`);
    prompt(outside);
    await settled();
    expect(get('a')!.title).toBe('Deck');
    await rm(outside);
  });

  it("the user's own name wins and stays", async () => {
    await writeFile(transcript(), `${aiTitle('Fix login bug')}\n`);
    prompt();
    await vi.waitFor(() => expect(get('a')!.title).toBe('Fix login bug'));
    send('a', 'UserPromptSubmit', { session_title: ' My  name\n' });
    expect(get('a')!.title).toBe('My name');
    send('a', 'Stop', { session_title: { odd: 1 } });
    expect(get('a')!.title).toBe('My name');
  });

  it('two of one project keep their numbers while others come and go', () => {
    send('a', 'UserPromptSubmit');
    send('b', 'UserPromptSubmit');
    send('x', 'UserPromptSubmit', { cwd: '/home/me/Other' });
    send('c', 'UserPromptSubmit');
    const names = () => Object.fromEntries(c.value().sessions.map((s) => [s.sessionId, s.title]));
    expect(names()).toEqual({ a: 'Deck', b: 'Deck 2', c: 'Deck 3', x: 'Other' });
    send('a', 'SessionEnd');
    send('c', 'Stop');
    expect(names()).toEqual({ b: 'Deck 2', c: 'Deck 3', x: 'Other' });
    // A new one takes the free number; one with a title needs none.
    send('d', 'UserPromptSubmit');
    send('b', 'UserPromptSubmit', { session_title: 'Named' });
    send('e', 'UserPromptSubmit');
    expect(names()).toEqual({ b: 'Named', c: 'Deck 3', d: 'Deck', e: 'Deck 2', x: 'Other' });
  });

  it('titleText: one line, nothing invisible, never half a character', () => {
    const t = (s: unknown) => titleText(s, 120);
    expect(t('  a\u0000b\n\tc\u2028d ')).toBe('a b c d');
    expect(t('ab\u202ecd\u2066e\u200f\ufeff')).toBe('abcde');
    expect(t('תיקון באג בהתחברות')).toBe('תיקון באג בהתחברות');
    for (const nothing of [undefined, 7, '', ' \n ', '\u202e\u200d', '\ud800'])
      expect(t(nothing)).toBe(undefined);
    expect(t('x'.repeat(120))).toBe('x'.repeat(120));
    expect(t('x'.repeat(5_000_000))).toBe(`${'x'.repeat(119)}…`);
    const family = '👨‍👩‍👧';
    const cut = t(`x${family.repeat(40)}`)!;
    expect(cut.length).toBeLessThanOrEqual(120);
    expect(cut).toBe(`x${family.repeat(14)}…`);
  });
});

describe('silent sessions', () => {
  it('"no news" after 30 minutes, until any event', () => {
    send('a', 'UserPromptSubmit');
    now += SESSION_QUIET_MS - 1;
    expect(get('a')!.quiet).toBeUndefined();
    now += 1;
    expect(get('a')).toMatchObject({ state: 'working', quiet: true });
    send('a', 'PostToolUse', { tool_name: 'Bash' });
    expect(get('a')).toMatchObject({ state: 'working' });
    expect(get('a')!.quiet).toBeUndefined();
    send('a', 'PermissionRequest', ask);
    now += SESSION_QUIET_MS;
    expect(get('a')!.quiet).toBeUndefined(); // it waits for the user, not the other way round
  });

  it('over: gone after 8 hours; waiting or no news: after 24, without an event', () => {
    vi.useFakeTimers({ now });
    try {
      const live = new ClaudeStatus(Date.now, { projectsDir: dir });
      const ev = (session_id: string, hook_event_name: string, extra: object = {}) =>
        live.handle({ hook_event_name, session_id, ...extra });
      ev('done', 'Stop');
      ev('stopped', 'Interrupt');
      ev('failed', 'StopFailure');
      ev('waits', 'PermissionRequest', ask);
      ev('works', 'UserPromptSubmit');
      const emit = vi.fn();
      live.provider().start('claude', emit);
      const shown = () =>
        (emit.mock.lastCall![0] as ClaudeValue).sessions.map((s) => s.sessionId).sort();
      vi.advanceTimersByTime(ENDED_TTL_MS - MIN);
      expect(shown()).toEqual(['done', 'failed', 'stopped', 'waits', 'works']);
      vi.advanceTimersByTime(MIN);
      expect(shown()).toEqual(['waits', 'works']);
      vi.advanceTimersByTime(SESSION_TTL_MS - ENDED_TTL_MS);
      expect(shown()).toEqual([]);
      // It comes back like any other.
      ev('works', 'PreToolUse', { tool_name: 'Read' });
      expect(shown()).toEqual(['works']);
      live.provider().stop('claude');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('more than fit', () => {
  const fill = (n: number, event: string) => {
    for (let i = 0; i < n; i++) send(`s${i}`, event);
  };

  it('9 sessions, the oldest needs input: it stays, the oldest finished one goes', () => {
    send('old', 'PermissionRequest', ask);
    send('w', 'UserPromptSubmit');
    fill(MAX_CLAUDE_SESSIONS - 2, 'Stop');
    send('new', 'UserPromptSubmit');
    expect(ids()).toHaveLength(MAX_CLAUDE_SESSIONS);
    expect(ids()).toEqual(expect.arrayContaining(['old', 'w', 'new']));
    expect(ids()).not.toContain('s0');
  });

  it('nothing finished: no news goes before work, work before waiting', () => {
    send('old', 'PermissionRequest', ask);
    send('quiet', 'UserPromptSubmit');
    now += SESSION_QUIET_MS;
    fill(MAX_CLAUDE_SESSIONS - 2, 'UserPromptSubmit');
    send('n1', 'UserPromptSubmit');
    expect(get('quiet')).toBeUndefined();
    send('n2', 'UserPromptSubmit');
    expect(get('s0')).toBeUndefined();
    expect(get('old')).toBeDefined();
  });

  it('one that has only started pushes no working one out', () => {
    fill(MAX_CLAUDE_SESSIONS, 'UserPromptSubmit');
    send('new', 'SessionStart', { source: 'startup' });
    expect(ids()).not.toContain('new');
    send('new', 'UserPromptSubmit');
    expect(ids()).toContain('new');
  });
});

it('events that only move `at` are not sent one by one', () => {
  vi.useFakeTimers({ now });
  try {
    const live = new ClaudeStatus(Date.now, { projectsDir: dir });
    const emit = vi.fn();
    const ev = (hook_event_name: string) =>
      live.handle({ hook_event_name, session_id: 's1', tool_name: 'Read' });
    ev('UserPromptSubmit');
    live.provider().start('claude', emit);
    emit.mockClear();
    for (let i = 0; i < 100; i++) {
      expect(ev('PostToolUse')).toBe(false);
      vi.advanceTimersByTime(500);
    }
    expect(emit).not.toHaveBeenCalled();
    // The next minute's look takes it along.
    vi.advanceTimersByTime(10_000);
    expect(emit).toHaveBeenCalledTimes(1);
    live.provider().stop('claude');
  } finally {
    vi.useRealTimers();
  }
});

it("no title in the daemon's log", async () => {
  const logs: string[] = [];
  const configDir = join(dir, 'config');
  const app = await buildServer({
    port: 7420, // never listens
    configDir,
    notify: async () => {},
    statusProviders: [],
    logger: { level: 'trace', stream: { write: (l: string) => void logs.push(l) } },
  });
  const token = (await readFile(join(configDir, 'hook-token'), 'utf8')).trim();
  const res = await app.inject({
    method: 'POST',
    url: '/hooks/claude',
    headers: { 'x-controllerdeck-hook': token, host: '127.0.0.1:7420' },
    payload: {
      hook_event_name: 'UserPromptSubmit',
      session_id: 's',
      session_title: 'PRIVATE title',
      prompt: 'PRIVATE prompt',
    },
  });
  expect(res.statusCode).toBe(204);
  expect(app.deck.claude.value().sessions[0]!.title).toBe('PRIVATE title');
  await app.close();
  expect(logs.length).toBeGreaterThan(0);
  expect(logs.join('')).not.toContain('PRIVATE');
});
