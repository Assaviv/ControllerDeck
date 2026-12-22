import { describe, expect, it, vi } from 'vitest';
import { ClaudeValue, MAX_CLAUDE_SESSIONS } from '@controllerdeck/protocol';
import { CLAUDE_SESSION_TTL_MS, ClaudeStatus, stateForEvent } from './claude.js';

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
      },
      { sessionId: 's2', state: 'working', project: 'other', message: '', at: 2000 },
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
    now = CLAUDE_SESSION_TTL_MS + 100;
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
    expect(c.handle(ev('SessionStart'))).toBe(false);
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
