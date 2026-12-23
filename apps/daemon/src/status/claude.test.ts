import { describe, expect, it, vi } from 'vitest';
import { ClaudeDetail, ClaudeValue, MAX_CLAUDE_SESSIONS } from '@controllerdeck/protocol';
import { SESSION_TTL_MS } from './claudeList.js';
import { ClaudeStatus, detailFor, stateForEvent } from './claude.js';

const ev = (hook_event_name: string, extra: Record<string, unknown> = {}) => ({
  hook_event_name,
  session_id: 's1',
  cwd: '/home/me/ControllerDeck',
  ...extra,
});

describe('stateForEvent', () => {
  it('maps the three hook events and ignores the rest', () => {
    expect(stateForEvent(ev('UserPromptSubmit'))).toBe('working');
    expect(stateForEvent(ev('Notification', { message: 'hi' }))).toBe('needs-input');
    expect(stateForEvent(ev('Stop'))).toBe('done');
    expect(stateForEvent(ev('PreToolUse'))).toBeNull();
    expect(stateForEvent(ev('Notification', { notification_type: 'auth_success' }))).toBeNull();
  });

  it('a finished tool after a question means back to work', () => {
    expect(stateForEvent(ev('PostToolUse'), 'needs-input')).toBe('working');
    expect(stateForEvent(ev('PostToolUseFailure'), 'needs-input')).toBe('working');
    expect(stateForEvent(ev('PostToolUse'), 'working')).toBeNull();
    expect(stateForEvent(ev('PostToolUse'))).toBeNull();
  });

  it('an interrupt (Esc) means stopped, not working', () => {
    expect(stateForEvent(ev('Interrupt', { source: 'user', reason: 'stop' }))).toBe('idle');
  });

  it('only questions are needs-input; idle_prompt clears a stale state but keeps Done', () => {
    const n = (notification_type: string) => ev('Notification', { notification_type });
    expect(stateForEvent(n('permission_prompt'))).toBe('needs-input');
    expect(stateForEvent(n('elicitation_dialog'))).toBe('needs-input');
    expect(stateForEvent(n('agent_completed'))).toBeNull();
    expect(stateForEvent(n('idle_prompt'), 'working')).toBe('idle');
    expect(stateForEvent(n('idle_prompt'), 'needs-input')).toBe('idle');
    expect(stateForEvent(n('idle_prompt'), 'done')).toBeNull();
    expect(stateForEvent(n('idle_prompt'))).toBeNull();
  });
});

describe('ClaudeStatus', () => {
  it('keeps one entry per session, newest first, with project and message', () => {
    let now = 1000;
    const c = new ClaudeStatus(() => now);
    c.handle(ev('UserPromptSubmit', { prompt: 'secret prompt' }));
    now = 2000;
    c.handle(ev('UserPromptSubmit', { session_id: 's2', cwd: '/tmp/other' }));
    now = 3000;
    c.handle(ev('Notification', { message: '  Claude needs your permission to use Bash  ' }));
    const v = c.value();
    expect(ClaudeValue.safeParse(v).success).toBe(true);
    expect(v.sessions).toEqual([
      {
        sessionId: 's1',
        state: 'needs-input',
        project: 'ControllerDeck',
        message: 'Claude needs your permission to use Bash',
        at: 3000,
        title: 'ControllerDeck',
        startedAt: 1000,
        since: 3000,
        turnStartedAt: 1000,
      },
      {
        sessionId: 's2',
        state: 'working',
        project: 'other',
        message: '',
        at: 2000,
        title: 'other',
        startedAt: 2000,
        since: 2000,
        turnStartedAt: 2000,
      },
    ]);
    // The prompt text is never kept.
    expect(JSON.stringify(v)).not.toContain('secret');
  });

  it('caps the list and drops sessions past their TTL', () => {
    let now = 0;
    const c = new ClaudeStatus(() => now);
    for (let i = 0; i < MAX_CLAUDE_SESSIONS + 3; i++) {
      now = i;
      c.handle(ev('Stop', { session_id: `s${i}` }));
    }
    expect(c.value().sessions).toHaveLength(MAX_CLAUDE_SESSIONS);
    expect(c.value().sessions[0]!.sessionId).toBe(`s${MAX_CLAUDE_SESSIONS + 2}`);
    now = SESSION_TTL_MS + 100;
    c.handle(ev('Stop', { session_id: 'fresh' }));
    expect(c.value().sessions.map((s) => s.sessionId)).toEqual(['fresh']);
  });

  it('clips long messages and a missing cwd gives an empty project', () => {
    const c = new ClaudeStatus(() => 1);
    c.handle({ hook_event_name: 'Notification', session_id: 'x', message: 'a'.repeat(2000) });
    const s = c.value().sessions[0]!;
    expect(s.project).toBe('');
    expect(s.message).toHaveLength(500);
    expect(ClaudeValue.safeParse(c.value()).success).toBe(true);
  });

  it('working → Esc → stopped, keeping the project', () => {
    const c = new ClaudeStatus(() => 1);
    c.handle(ev('UserPromptSubmit'));
    c.handle({ hook_event_name: 'Interrupt', session_id: 's1' });
    expect(c.value().sessions[0]).toMatchObject({ state: 'idle', project: 'ControllerDeck' });
  });

  it('SessionEnd removes the session', () => {
    const c = new ClaudeStatus(() => 1);
    const emit = vi.fn();
    c.provider().start('claude', emit);
    c.handle(ev('UserPromptSubmit'));
    c.handle(ev('UserPromptSubmit', { session_id: 's2' }));
    emit.mockClear();
    expect(c.handle(ev('SessionEnd', { reason: 'prompt_input_exit' }))).toBe(true);
    expect(c.value().sessions.map((s) => s.sessionId)).toEqual(['s2']);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(c.handle(ev('SessionEnd'))).toBe(false);
  });

  it('ignores untracked events without emitting', () => {
    const c = new ClaudeStatus();
    const emit = vi.fn();
    c.provider().start('claude', emit);
    emit.mockClear();
    expect(c.handle(ev('ConfigChange'))).toBe(false);
    expect(emit).not.toHaveBeenCalled();
  });

  it('provider: emits the current value on start, changes while started, and keeps state when stopped', () => {
    const c = new ClaudeStatus(() => 5);
    const p = c.provider();
    expect(p.matches('claude')).toBe(true);
    expect(p.matches('sys.cpu')).toBe(false);
    const emit = vi.fn();
    p.start('claude', emit);
    expect(emit).toHaveBeenLastCalledWith({ sessions: [] });
    c.handle(ev('Stop'));
    expect(emit).toHaveBeenCalledTimes(2);
    p.stop('claude');
    c.handle(ev('UserPromptSubmit'));
    expect(emit).toHaveBeenCalledTimes(2);
    const again = vi.fn();
    p.start('claude', again);
    expect(again).toHaveBeenCalledWith({
      sessions: [expect.objectContaining({ sessionId: 's1', state: 'working' })],
    });
  });
});

describe('needs-input detail', () => {
  const perm = (tool_name: string, tool_input: unknown, extra: Record<string, unknown> = {}) =>
    ev('PermissionRequest', { tool_name, tool_input, ...extra });
  const ask = (questions: unknown) =>
    ev('PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions } });

  it('PermissionRequest and AskUserQuestion are needs-input; other tools mean working', () => {
    expect(stateForEvent(perm('Bash', { command: 'ls' }))).toBe('needs-input');
    expect(stateForEvent(ask([]))).toBe('needs-input');
    expect(stateForEvent(ev('PreToolUse', { tool_name: 'Bash' }), 'done')).toBe('working');
    // A tool running next to an open question doesn't answer it.
    expect(stateForEvent(ev('PreToolUse', { tool_name: 'Bash' }), 'needs-input')).toBeNull();
  });

  it('shows one line per tool kind', () => {
    expect(
      detailFor(perm('Bash', { command: 'rm -rf node_modules', description: 'Clean' })),
    ).toEqual({
      kind: 'permission',
      tool: 'Bash',
      summary: 'rm -rf node_modules',
      description: 'Clean',
    });
    expect(detailFor(perm('WebFetch', { url: 'https://x.dev', prompt: 'p' }))).toEqual({
      kind: 'permission',
      tool: 'WebFetch',
      summary: 'https://x.dev',
    });
    expect(detailFor(perm('Grep', { pattern: 'TODO', path: '/src' }))?.summary).toBe(
      'TODO in /src',
    );
    expect(detailFor(perm('WebSearch', { query: 'zod 4' }))?.summary).toBe('zod 4');
    expect(detailFor(perm('Agent', { description: 'Find it', prompt: 'long' }))?.summary).toBe(
      'Find it',
    );
    expect(detailFor(perm('mcp__gh__create_issue', { title: 't', url: 'https://gh' }))).toEqual({
      kind: 'permission',
      tool: 'mcp__gh__create_issue',
      summary: 'https://gh',
    });
    // Odd shapes: the tool alone, never a 400 or a crash.
    expect(detailFor(perm('Bash', 'not an object'))).toEqual({ kind: 'permission', tool: 'Bash' });
    expect(detailFor(perm('Bash', { command: 42 }))).toEqual({ kind: 'permission', tool: 'Bash' });
    expect(detailFor(ev('PermissionRequest'))).toBeUndefined();
    expect(detailFor(ev('PermissionRequest', { tool_name: ['x'] }))).toBeUndefined();
  });

  it('never keeps file contents or edits', () => {
    const c = new ClaudeStatus(() => 1);
    c.handle(perm('Write', { file_path: '/a/secret.env', content: 'TOKEN=hunter2' }));
    expect(c.value().sessions[0]!.detail).toEqual({
      kind: 'permission',
      tool: 'Write',
      summary: '/a/secret.env',
    });
    c.handle(
      perm('Edit', { file_path: '/a/b.ts', old_string: 'OLDSECRET', new_string: 'NEWSECRET' }),
    );
    const json = JSON.stringify(c.value());
    for (const secret of ['hunter2', 'OLDSECRET', 'NEWSECRET']) expect(json).not.toContain(secret);
  });

  it('keeps the questions and options of AskUserQuestion, within the caps', () => {
    const q = (i: number) => ({
      question: `Which ${i}?`,
      header: 'Pick',
      multiSelect: i === 0,
      options: Array.from({ length: 9 }, (_, j) => ({ label: `o${j}`, description: `d${j}` })),
    });
    const d = detailFor(ask([q(0), { junk: true }, 'x', q(1), q(2), q(3), q(4)]));
    expect(ClaudeDetail.safeParse(d).success).toBe(true);
    if (d?.kind !== 'question') throw new Error('not a question');
    expect(d.questions).toHaveLength(4);
    expect(d.questions[0]).toMatchObject({
      header: 'Pick',
      question: 'Which 0?',
      multiSelect: true,
    });
    expect(d.questions[0]!.options).toHaveLength(6);
    expect(d.questions[0]!.options[0]).toEqual({ label: 'o0', description: 'd0' });
    expect(d.questions[1]!.multiSelect).toBe(false);
    expect(detailFor(ask('nope'))).toBeUndefined();
  });

  it('clips long strings with "…" and stays valid', () => {
    const d = detailFor(perm('Bash', { command: 'x'.repeat(5000), description: 'y'.repeat(5000) }));
    expect(d).toMatchObject({ kind: 'permission' });
    if (d?.kind !== 'permission') return;
    expect(d.summary).toHaveLength(1000);
    expect(d.summary!.endsWith('…')).toBe(true);
    expect(d.description).toHaveLength(500);
    const big = detailFor(
      ask([
        {
          question: 'q'.repeat(900),
          header: 'h'.repeat(90),
          options: [{ label: 'l'.repeat(900) }],
        },
      ]),
    );
    expect(ClaudeDetail.safeParse(big).success).toBe(true);
  });

  it('a later Notification keeps the detail; any other state clears it', () => {
    let now = 1;
    const c = new ClaudeStatus(() => now++);
    c.handle(perm('Bash', { command: 'npm test' }));
    expect(c.value().sessions[0]).toMatchObject({
      state: 'needs-input',
      message: 'Claude needs your permission to use Bash',
      detail: { summary: 'npm test' },
    });
    c.handle(ev('Notification', { notification_type: 'permission_prompt', message: 'Hey' }));
    expect(c.value().sessions[0]).toMatchObject({
      message: 'Hey',
      detail: { summary: 'npm test' },
    });
    expect(ClaudeValue.safeParse(c.value()).success).toBe(true);
    c.handle(ev('PostToolUse'));
    expect(c.value().sessions[0]).toEqual(
      expect.objectContaining({ state: 'working', message: '' }),
    );
    expect(c.value().sessions[0]!.detail).toBeUndefined();

    c.handle(ask([{ question: 'Which framework?', options: [{ label: 'React' }] }]));
    expect(c.value().sessions[0]!.message).toBe('Which framework?');
    c.handle(ev('Stop'));
    expect(c.value().sessions[0]!.detail).toBeUndefined();
    // A plain Notification (no hook detail) has none either.
    c.handle(ev('Notification', { message: 'Claude needs your permission to use Bash' }));
    expect(c.value().sessions[0]!.detail).toBeUndefined();
  });
});
