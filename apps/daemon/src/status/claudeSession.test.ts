import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeValue } from '@controllerdeck/protocol';
import {
  ACTIVE_TTL_MS,
  ClaudeStatus,
  SUBAGENT_DROP_MS,
  SUBAGENT_QUIET_MS,
  type ClaudeHookBody,
} from './claude.js';

// Session details (09/01). The events have the fields Claude Code's hooks reference lists,
// with made-up texts.

const START = 1_000_000;
let now: number;
let c: ClaudeStatus;
beforeEach(() => {
  now = START;
  c = new ClaudeStatus(() => now, { projectsDir: '/nonexistent' });
});

/** Sends an event one second after the last one; `sent` = when its hook started. */
const send = (hook_event_name: string, extra: Partial<ClaudeHookBody> = {}, sent?: number) => {
  now += 1000;
  c.handle({ hook_event_name, session_id: 's1', cwd: '/home/me/Deck', ...extra }, sent);
  expect(ClaudeValue.safeParse(c.value()).error).toBeUndefined();
  return now;
};
const s = (i = 0) => c.value().sessions[i]!;
const callAgent = (description: string, subagent_type = 'Explore', extra = {}, sent?: number) =>
  send(
    'PreToolUse',
    {
      tool_name: 'Agent',
      tool_input: { description, subagent_type, prompt: 'SECRET prompt' },
      ...extra,
    },
    sent,
  );
const agent = (agent_id: string, agent_type = 'Explore') => ({ agent_id, agent_type });
const tool = (tool_name: string, tool_input: object = {}) => ({ tool_name, tool_input });

describe('subagents', () => {
  beforeEach(() => void send('UserPromptSubmit'));

  it('two at once: descriptions are paired in order, and each ends by itself', () => {
    callAgent('First');
    callAgent('Second');
    const a = send('SubagentStart', agent('a'));
    send('SubagentStart', agent('b'));
    expect(s().subagents).toEqual([
      { id: 'a', type: 'Explore', description: 'First', state: 'running', startedAt: a },
      expect.objectContaining({ id: 'b', description: 'Second', state: 'running' }),
    ]);
    const end = send('SubagentStop', agent('b'));
    expect(s().subagents).toEqual([
      expect.objectContaining({ id: 'a', state: 'running' }),
      expect.objectContaining({ id: 'b', state: 'done', endedAt: end }),
    ]);
    expect(s().state).toBe('working');
    expect(JSON.stringify(c.value())).not.toContain('SECRET');
  });

  it('a call that arrives after its start is still paired (async hook)', () => {
    const called = now + 10;
    send('SubagentStart', agent('a'));
    callAgent('Late', 'Explore', {}, called);
    expect(s().subagents![0]).toMatchObject({ id: 'a', description: 'Late' });
  });

  it("the call's result and background_tasks correct a wrong pairing", () => {
    callAgent('First', 'Explore', { tool_use_id: 't1' });
    callAgent('Second', 'Explore', { tool_use_id: 't2' });
    send('SubagentStart', agent('b'));
    send('SubagentStart', agent('a'));
    send('PostToolUse', {
      ...tool('Agent', { description: 'First' }),
      tool_use_id: 't1',
      tool_response: { status: 'async_launched', agentId: 'a' },
    });
    send('Stop', {
      background_tasks: [
        { id: 'a', type: 'subagent', status: 'running', description: 'First' },
        { id: 'b', type: 'subagent', status: 'running', description: 'Second' },
      ],
    });
    expect(s().subagents!.map((x) => [x.id, x.description, x.state])).toEqual([
      ['b', 'Second', 'running'],
      ['a', 'First', 'running'],
    ]);
  });

  it('a resumed one runs again and keeps its description', () => {
    callAgent('Work');
    send('SubagentStart', agent('a'));
    send('SubagentStop', agent('a'));
    const again = send('SubagentStart', agent('a'));
    expect(s().subagents).toEqual([
      { id: 'a', type: 'Explore', description: 'Work', state: 'running', startedAt: again },
    ]);
  });

  it('one that never ends: "no news" after 30 minutes, gone after 2 hours', () => {
    send('SubagentStart', agent('a'));
    now += SUBAGENT_QUIET_MS - 1;
    expect(s().subagents![0]!.quiet).toBeUndefined();
    now += 1;
    expect(s().subagents![0]).toMatchObject({ state: 'running', quiet: true });
    // Any event of it is news.
    send('PostToolUse', { ...agent('a'), ...tool('Read') });
    expect(s().subagents![0]!.quiet).toBeUndefined();
    now += SUBAGENT_DROP_MS;
    expect(s().subagents).toBeUndefined();
  });

  it("Claude Code's own helpers and web-fetch are not counted", () => {
    send('SubagentStop', { agent_id: 'h1', agent_type: '' });
    send('SubagentStop', agent('h2', 'my-main-agent'));
    callAgent('Fetch', 'web-fetch');
    callAgent('Real', 'Explore');
    send('SubagentStart', agent('a'));
    expect(s().subagents).toEqual([expect.objectContaining({ id: 'a', description: 'Real' })]);
  });

  it('keeps 16 running and the last 8 finished', () => {
    for (let i = 0; i < 12; i++) {
      send('SubagentStart', agent(`d${i}`));
      send('SubagentStop', agent(`d${i}`));
    }
    for (let i = 0; i < 20; i++) send('SubagentStart', agent(`r${i}`));
    const ids = s().subagents!.map((x) => x.id);
    expect(ids).toHaveLength(24);
    expect(ids.slice(0, 2)).toEqual(['d4', 'd5']);
    expect(ids.at(-1)).toBe('r19');
  });

  it('a turn that ends with nothing in the background ends the ones without an end', () => {
    send('SubagentStart', agent('a'));
    send('Stop', { background_tasks: [{ id: 'x', type: 'workflow' }] });
    expect(s().subagents![0]!.state).toBe('running');
    const end = send('Stop', { background_tasks: [] });
    expect(s().subagents![0]).toMatchObject({ state: 'done', endedAt: end });
  });

  it('all go with the session, and a late async event does not bring it back', () => {
    send('SubagentStart', agent('a'));
    const called = now + 1;
    send('SessionEnd');
    send('PreToolUse', tool('Read'), called);
    expect(c.value().sessions).toEqual([]);
    send('UserPromptSubmit');
    expect(s().subagents).toBeUndefined();
  });
});

describe('whose event is it?', () => {
  const question = tool('AskUserQuestion', { questions: [{ question: 'Which?', options: [] }] });
  const permission = { ...agent('a'), ...tool('Bash', { command: 'npm test' }) };
  beforeEach(() => {
    send('UserPromptSubmit');
    send('SubagentStart', agent('a'));
  });

  it('a question stays "Needs input" while a subagent goes on working', () => {
    send('PreToolUse', question);
    for (const e of ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'PreCompact'])
      send(e, { ...agent('a'), ...tool('Read') });
    send('SubagentStop', agent('a'));
    expect(s()).toMatchObject({ state: 'needs-input', detail: { kind: 'question' } });
    expect(s().context).toBeUndefined();
    send('PostToolUse', question);
    expect(s().state).toBe('working');
  });

  it("a subagent's request shows its type, and only its own events clear it", () => {
    send('PermissionRequest', permission);
    expect(s()).toMatchObject({
      state: 'needs-input',
      message: 'Claude (Explore) needs your permission to use Bash',
      detail: { kind: 'permission', summary: 'npm test' },
    });
    // The reminder ~6 s later doesn't say whose it is.
    send('Notification', { notification_type: 'permission_prompt', message: 'Claude needs…' });
    send('PostToolUse', tool('Read'));
    send('SubagentStart', agent('b'));
    send('PostToolUse', { ...agent('b'), ...tool('Read') });
    expect(s()).toMatchObject({
      state: 'needs-input',
      message: expect.stringContaining('Explore'),
    });
    send('PostToolUse', permission);
    expect(s()).toMatchObject({ state: 'working', message: '' });
    expect(s().detail).toBeUndefined();
  });

  it('two requests at once: the second stays when the first is answered', () => {
    send('SubagentStart', agent('b', 'Plan'));
    send('PermissionRequest', permission);
    send('PermissionRequest', { ...agent('b', 'Plan'), ...tool('Write', { file_path: '/x' }) });
    send('PostToolUse', permission);
    expect(s()).toMatchObject({ state: 'needs-input', detail: { tool: 'Write' } });
    send('SubagentStop', agent('b', 'Plan'));
    expect(s().state).toBe('working');
  });

  it('a request of a background subagent goes back to "background" when answered', () => {
    const tasks = [{ id: 'a', type: 'subagent', status: 'running', description: 'x' }];
    send('Stop', { background_tasks: tasks });
    send('PermissionRequest', permission);
    expect(s().state).toBe('needs-input');
    send('PostToolUse', permission);
    expect(s().state).toBe('background');
  });

  it("Esc clears it, and so does the result of the subagent's call", () => {
    send('PermissionRequest', permission);
    send('Interrupt');
    expect(s().state).toBe('idle');
    send('UserPromptSubmit');
    // web-fetch reports no start or end, but its requests do come.
    send('PermissionRequest', { ...agent('w', 'web-fetch'), ...tool('WebFetch') });
    expect(s().state).toBe('needs-input');
    send('PostToolUse', {
      ...tool('Agent'),
      tool_response: { status: 'completed', agentId: 'w' },
    });
    expect(s().state).toBe('working');
  });

  it("a subagent's model, mode and folder are not the session's", () => {
    send('PostToolUse', {
      ...agent('a'),
      cwd: '/elsewhere',
      model: 'claude-haiku-5-5',
      permission_mode: 'plan',
      context_window: { context_window_size: 5 },
    });
    expect(s().project).toBe('Deck');
    for (const k of ['model', 'mode', 'context'] as const) expect(s()[k]).toBeUndefined();
  });
});

describe('background work', () => {
  it('a turn that ends with a running task is "background", and done when it is finished', () => {
    send('UserPromptSubmit');
    send('Stop', {
      background_tasks: [
        { id: 't', type: 'subagent', status: 'running', description: 'Build', command: 'SECRET' },
      ],
    });
    expect(s()).toMatchObject({
      state: 'background',
      background: { tasks: [{ type: 'subagent', description: 'Build' }] },
    });
    expect(JSON.stringify(c.value())).not.toContain('SECRET');
    // The terminal's reminder is about the prompt, not about the task.
    send('Notification', { notification_type: 'idle_prompt' });
    expect(s().state).toBe('background');
    send('PreToolUse', tool('Read', { file_path: '/a/log.txt' }));
    expect(s().state).toBe('working');
    send('Stop', { background_tasks: [] });
    expect(s().state).toBe('done');
    expect(s().background).toBeUndefined();
  });

  it('a dev server or a watcher that keeps running does not keep the session from "done"', () => {
    const server = { id: 't', type: 'shell', status: 'running', description: 'Dev server' };
    const watcher = { id: 'm', type: 'monitor', status: 'running', description: 'Log' };
    send('UserPromptSubmit');
    send('Stop', { background_tasks: [server, watcher] });
    expect(s().state).toBe('done');
    expect(s().background!.tasks).toHaveLength(2); // still shown in the sheet
    // Next to a subagent it is still Claude's work.
    send('UserPromptSubmit');
    send('Stop', { background_tasks: [server, { id: 'a', type: 'subagent', description: 'x' }] });
    expect(s().state).toBe('background');
  });

  it('wake-ups alone keep "done", with the next one until it has passed', () => {
    send('Stop', { background_tasks: [], session_crons: [{ schedule: '* * * * *', prompt: 'X' }] });
    expect(s().state).toBe('done');
    expect(s().background).toEqual({ tasks: [], nextWakeupAt: expect.any(Number) });
    now = s().background!.nextWakeupAt!;
    expect(s().background).toBeUndefined();
  });

  it('older versions without the list: done', () => {
    send('Stop');
    expect(s().state).toBe('done');
  });

  it('a subagent that stops leaves the list', () => {
    send('UserPromptSubmit');
    send('SubagentStart', agent('a'));
    const tasks = [
      { id: 'a', type: 'subagent', description: 'x' },
      { id: 't', type: 'shell', description: 'y' },
    ];
    send('Stop', { background_tasks: tasks });
    expect(s().background!.tasks).toHaveLength(2);
    send('SubagentStop', { ...agent('a'), background_tasks: tasks });
    expect(s().background!.tasks).toEqual([{ type: 'shell', description: 'y' }]);
    expect(s().state).toBe('background');
  });
});

describe('activity, model and errors', () => {
  it('shows the last tool of the turn, and clears it with the turn', () => {
    const start = send('UserPromptSubmit');
    const since = send('PreToolUse', tool('Edit', { file_path: '/x/Grid.tsx', new_string: 'S' }));
    expect(s().activity).toEqual({ tool: 'Edit', text: 'Editing Grid.tsx', since });
    expect(s().turnStartedAt).toBe(start);
    send('PostToolUse', tool('Edit'));
    expect(s().activity).toBeDefined();
    send('Stop');
    expect(s().activity).toBeUndefined();
    expect(s().turnStartedAt).toBeUndefined();
  });

  it('ignores an activity older than the last event', () => {
    send('UserPromptSubmit');
    send('PreToolUse', tool('Read', { file_path: '/new' }));
    send('PreToolUse', tool('Read', { file_path: '/old' }), now - 500);
    expect(s().activity!.text).toBe('Reading new');
    const late = now + 1;
    send('Stop');
    send('PreToolUse', tool('Read', { file_path: '/late' }), late);
    expect(s()).toMatchObject({ state: 'done' });
    expect(s().activity).toBeUndefined();
  });

  it('a late copy of a question does not open it again', () => {
    const q = tool('AskUserQuestion', { questions: [{ question: 'Which?' }] });
    const asked = send('PreToolUse', q);
    send('PostToolUse', q);
    send('PreToolUse', q, asked);
    expect(s().state).toBe('working');
  });

  it('model, effort and mode come from any event of the main conversation', () => {
    send('SessionStart', { source: 'startup', model: 'claude-opus-5-6' });
    expect(s()).toMatchObject({ state: 'idle', model: 'Opus 5.6' });
    send('PreToolUse', {
      ...tool('Read'),
      model: 'claude-opus-5-6',
      effort: { level: 'high' },
      permission_mode: 'plan',
      context_window: { context_window_size: 200_000 },
    });
    expect(s()).toMatchObject({ effort: 'high', mode: 'plan', context: { window: 200_000 } });
    // The new model's window isn't known yet.
    send('PostModelSwitch', { from_model: 'x', to_model: 'other-model' });
    expect(s().model).toBe('other-model');
    expect(s().context).toBeUndefined();
  });

  it('odd shapes drop their field, not the event', () => {
    const odd = { effort: 'high', context_window: [], background_tasks: 'x', session_crons: 7 };
    send('Stop', { ...odd, error: {}, tool_response: 4 });
    expect(s()).toEqual({
      sessionId: 's1',
      state: 'done',
      project: 'Deck',
      message: '',
      at: now,
      title: 'Deck',
      startedAt: now,
      since: now,
    });
  });

  it('a failed turn says why, until the next prompt', () => {
    send('UserPromptSubmit');
    send('StopFailure', { error: 'rate_limit' });
    expect(s()).toMatchObject({ state: 'error', error: 'rate_limit' });
    send('UserPromptSubmit');
    expect(s().error).toBeUndefined();
    send('StopFailure', { error: 'API Error: some SECRET text' });
    expect(s().error).toBe('unknown');
  });

  it('a session that only started comes last; a compaction does not reset one', () => {
    send('UserPromptSubmit');
    send('SessionStart', { session_id: 's2', source: 'startup' });
    expect(c.value().sessions.map((x) => x.sessionId)).toEqual(['s1', 's2']);
    send('SubagentStart', agent('a'));
    send('SessionStart', { source: 'compact' });
    expect(s()).toMatchObject({ state: 'working', subagents: [{ id: 'a' }] });
    send('SessionStart', { source: 'resume' });
    expect(s().state).toBe('idle');
    expect(s().subagents).toBeUndefined();
  });

  it('events that are not about the state keep the order', () => {
    send('UserPromptSubmit', { session_id: 's2' });
    send('UserPromptSubmit');
    send('PreToolUse', { session_id: 's2', ...tool('Read') });
    expect(s().sessionId).toBe('s1');
  });
});

describe('context and tokens', () => {
  let dir: string;
  let transcript_path: string;
  const line = (id: string, at: number, input: number) =>
    JSON.stringify({
      type: 'assistant',
      timestamp: new Date(at).toISOString(),
      message: {
        id,
        content: 'SECRET',
        usage: {
          input_tokens: input,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
          output_tokens: 1,
        },
      },
    }) + '\n';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cd-claude-'));
    await mkdir(join(dir, 'p'));
    transcript_path = join(dir, 'p', 's1.jsonl');
    c = new ClaudeStatus(() => now, { projectsDir: dir });
  });
  afterEach(() => rm(dir, { recursive: true }));
  const window = { context_window: { context_window_size: 1000 } };

  it('reads at PostToolUse; "compacted" until an answer after the compaction', async () => {
    await writeFile(transcript_path, line('a', now, 500));
    send('PostToolUse'); // unknown session: nothing to read for
    send('UserPromptSubmit', { transcript_path });
    send('PostToolUse', { transcript_path, ...window });
    await vi.waitFor(() => expect(s().context).toEqual({ tokens: 500, window: 1000 }));
    expect(s().tokens).toEqual({ input: 500, output: 1, cacheRead: 0, cacheWrite: 0 });

    send('PreCompact', { transcript_path });
    expect(s().context).toEqual({ tokens: 500, window: 1000, compaction: 'running' });
    send('PostCompact', { transcript_path, compact_summary: 'SECRET' });
    expect(s().context).toEqual({ window: 1000, compaction: 'done' });

    await writeFile(transcript_path, line('a', START, 500) + line('b', now + 500, 80));
    now += 5000;
    send('PostToolUse', { transcript_path });
    await vi.waitFor(() => expect(s().context).toEqual({ tokens: 80, window: 1000 }));
    expect(JSON.stringify(c.value())).not.toContain('SECRET');
  });

  it('with the transcript unreadable, everything else still works', async () => {
    send('UserPromptSubmit', { transcript_path: '/etc/passwd' });
    send('PreToolUse', { ...tool('Read', { file_path: '/a/b' }), ...window });
    send('PostToolUse');
    await new Promise((r) => setTimeout(r, 50));
    expect(s()).toMatchObject({ state: 'working', activity: { text: 'Reading b' } });
    expect(s().context).toEqual({ window: 1000 });
    expect(s().tokens).toBeUndefined();
  });
});

describe('for the plan usage (09/02)', () => {
  it('says when a turn starts and ends, and whether any session is active', () => {
    const turns: string[] = [];
    c.onTurn = (what) => turns.push(what);
    send('SessionStart');
    expect(c.isActive()).toBe(false);
    send('UserPromptSubmit');
    send('PreToolUse', tool('Bash'));
    expect(c.isActive()).toBe(true);
    send('PostToolUse', { ...tool('Bash'), ...agent('a') });
    send('Stop');
    expect(c.isActive()).toBe(false);
    send('UserPromptSubmit', { session_id: 's2' });
    send('StopFailure', { session_id: 's2' });
    expect(turns).toEqual(['active', 'ended', 'active', 'ended']);
  });

  it('a session that went silent while working stops counting', () => {
    send('UserPromptSubmit');
    now += ACTIVE_TTL_MS;
    expect(c.isActive()).toBe(false);
  });
});

describe('rate', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('at most two updates a second; a change of state goes out at once', () => {
    const live = new ClaudeStatus(Date.now, { projectsDir: '/nonexistent' });
    const emit = vi.fn();
    live.provider().start('claude', emit);
    const ev = (hook_event_name: string, extra: object = {}) =>
      live.handle({ hook_event_name, session_id: 's1', ...extra });
    ev('UserPromptSubmit');
    emit.mockClear();
    for (let i = 0; i < 40; i++) {
      ev('PreToolUse', tool('Read', { file_path: `/f${i}` }));
      vi.advanceTimersByTime(50); // 2 s in all
    }
    expect(emit.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(emit.mock.calls.length).toBeLessThanOrEqual(5);
    vi.advanceTimersByTime(500);
    expect(emit.mock.lastCall![0].sessions[0].activity.text).toBe('Reading f39');

    ev('PreToolUse', tool('Read', { file_path: '/x' }));
    ev('PreToolUse', tool('Read', { file_path: '/y' }));
    emit.mockClear();
    ev('Stop');
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.lastCall![0].sessions[0].state).toBe('done');
    // The update that was waiting is part of it.
    vi.advanceTimersByTime(5000);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('"no news" reaches the phone without an event', () => {
    const live = new ClaudeStatus(Date.now, { projectsDir: '/nonexistent' });
    const emit = vi.fn();
    live.handle({ hook_event_name: 'UserPromptSubmit', session_id: 's1' });
    live.handle({ hook_event_name: 'SubagentStart', session_id: 's1', ...agent('a') });
    live.provider().start('claude', emit);
    vi.advanceTimersByTime(SUBAGENT_QUIET_MS + 60_000);
    expect(emit.mock.lastCall![0].sessions[0].subagents[0].quiet).toBe(true);
    live.provider().stop('claude');
    expect(vi.getTimerCount()).toBe(0);
  });
});
