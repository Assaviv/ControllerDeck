import { describe, expect, it } from 'vitest';
import type { ClaudeAskMessage } from '@controllerdeck/protocol';
import type { ClaudeHookBody } from '../status/claude.js';
import type { DeckSocket } from '../ws/socket.js';
import { ASK_TTL_MS, ClaudeAsks, MAX_ASKS } from './asks.js';

/** A socket that keeps what it was sent. */
export function fakeDeck() {
  const got: ClaudeAskMessage[] = [];
  const socket = { OPEN: 1, readyState: 1, send: (t: string) => got.push(JSON.parse(t)) };
  return { got, socket: socket as unknown as DeckSocket, last: () => got.at(-1)! };
}

const body = (hook_event_name: string, extra: Record<string, unknown> = {}): ClaudeHookBody => ({
  hook_event_name,
  session_id: 's1',
  ...extra,
});
const bash = (command: string, extra: Record<string, unknown> = {}) =>
  body('PermissionRequest', { tool_name: 'Bash', tool_input: { command }, ...extra });
const done = (command: string, extra: Record<string, unknown> = {}) =>
  body('PostToolUse', { tool_name: 'Bash', tool_input: { command }, ...extra });
const command = (m: ClaudeAskMessage) =>
  m.ask?.request.kind === 'permission' ? m.ask.request.fields[0]!.text : undefined;

function setup() {
  let now = 1_000_000;
  const asks = new ClaudeAsks({ now: () => now });
  const deck = fakeDeck();
  asks.watch({ type: 'claude.watch', sessionId: 's1' }, deck.socket, 'dev');
  return { asks, deck, tick: (ms: number) => (now += ms) };
}

describe('Claude’s open requests (09/05)', () => {
  it('go only to a socket that watches the session, with the whole input', () => {
    const { asks, deck } = setup();
    const other = fakeDeck();
    const closed = fakeDeck();
    asks.watch({ type: 'claude.watch', sessionId: 's2' }, other.socket, 'dev');
    asks.watch({ type: 'claude.watch', sessionId: 's1' }, closed.socket, 'dev');
    asks.watch({ type: 'claude.watch', sessionId: null }, closed.socket, 'dev');
    const long = `echo ${'x'.repeat(3000)}`;
    asks.handle(bash(long, { tool_input: { command: long, run_in_background: true } }));
    expect(deck.last()).toMatchObject({
      total: 1,
      ask: {
        request: {
          tool: 'Bash',
          cut: false,
          fields: [
            { name: 'Command', text: long },
            { name: 'run_in_background', text: 'true' },
          ],
        },
      },
    });
    expect(JSON.stringify([other.got, closed.got])).not.toContain('xxx');
    asks.drop(deck.socket);
    const before = deck.got.length;
    asks.handle(bash('ls'));
    expect(deck.got).toHaveLength(before);
  });

  it('come oldest first, one at a time', () => {
    const { asks, deck, tick } = setup();
    asks.handle(bash('one'));
    tick(10);
    asks.handle(bash('two', { agent_id: 'a', agent_type: 'Explore' }));
    expect(deck.last()).toMatchObject({ total: 2 });
    expect(command(deck.last())).toBe('one');
    asks.handle(done('one'));
    expect(deck.last()).toMatchObject({ total: 1, ended: 'pc', ask: { agent: 'Explore' } });
    expect(command(deck.last())).toBe('two');
  });

  it.each([
    ['the tool finished', done('ls')],
    ['the tool failed', { ...done('ls'), hook_event_name: 'PostToolUseFailure' }],
    ['the turn ended', body('Stop')],
    ['Esc', body('Interrupt')],
    ['a new prompt', body('UserPromptSubmit')],
    ['the session ended', body('SessionEnd')],
    ['the user is idle', body('Notification', { notification_type: 'idle_prompt' })],
  ])('are dropped when %s', (_n, event) => {
    const { asks, deck, tick } = setup();
    asks.handle(bash('ls'));
    tick(5000);
    asks.handle(event as ClaudeHookBody);
    expect(asks.size).toBe(0);
    expect(deck.last()).toEqual({ type: 'claude.ask', sessionId: 's1', total: 0, ended: 'pc' });
  });

  it('stay while something else goes on', () => {
    const { asks, tick } = setup();
    asks.handle(bash('ls'));
    // A call made together with it, finishing first.
    asks.handle(body('PreToolUse', { tool_name: 'Read', tool_input: {} }));
    tick(5000);
    asks.handle(done('other'));
    asks.handle(done('ls', { session_id: 's2' }));
    asks.handle(done('ls', { agent_id: 'a' }));
    asks.handle(body('Notification', { notification_type: 'permission_prompt' }));
    asks.handle(body('SessionStart', { source: 'compact' }));
    expect(asks.size).toBe(1);
    // After "No" on the PC there is no event of its own: the next call shows it.
    asks.handle(body('PreToolUse', { tool_name: 'Read', tool_input: {} }));
    expect(asks.size).toBe(0);
  });

  it('of a subagent outlive the end of the main turn', () => {
    const { asks, tick } = setup();
    asks.handle(bash('ls', { agent_id: 'a', agent_type: 'Explore' }));
    tick(3000);
    asks.handle(body('Stop', { background_tasks: [{ id: 'a', type: 'subagent' }] }));
    asks.handle(body('UserPromptSubmit'));
    expect(asks.size).toBe(1);
    asks.handle(body('SubagentStop', { agent_id: 'a' }));
    expect(asks.size).toBe(0);
  });

  it('a question told by two events is one request, and ends with its answer', () => {
    const { asks, deck, tick } = setup();
    const questions = [{ question: 'Tea?', options: [{ label: 'Yes' }, { label: 'No' }] }];
    const q = { tool_name: 'AskUserQuestion', tool_input: { questions } };
    asks.handle(body('PreToolUse', q), 1_000_000);
    asks.handle(body('PermissionRequest', q), 1_000_000);
    expect(asks.size).toBe(1);
    expect(deck.last().ask!.request).toEqual({
      kind: 'question',
      questions: [
        { question: 'Tea?', multiSelect: false, options: [{ label: 'Yes' }, { label: 'No' }] },
      ],
      cut: false,
    });
    tick(100);
    const answered = { questions, answers: { 'Tea?': 'Yes' } };
    asks.handle(body('PostToolUse', { ...q, tool_input: answered }));
    expect(asks.size).toBe(0);
    // The copy from the background hook arrives late.
    asks.handle(body('PreToolUse', q), 1_000_010);
    expect(asks.size).toBe(0);
  });

  it('the same command asked again is a new request', () => {
    const { asks, deck, tick } = setup();
    asks.handle(bash('ls'));
    const first = deck.last().ask!.askId;
    tick(10_000);
    asks.handle(bash('ls'));
    expect(asks.size).toBe(1);
    expect(deck.last().ask!.askId).not.toBe(first);
  });

  it('are kept neither without limit nor for ever', () => {
    const { asks, tick } = setup();
    for (let i = 0; i < MAX_ASKS + 5; i++) asks.handle(bash(`c${i}`, { session_id: `x${i}` }));
    expect(asks.size).toBe(MAX_ASKS);
    tick(ASK_TTL_MS + 1);
    asks.handle(body('Stop', { session_id: 'z' }));
    expect(asks.size).toBe(0);
  });
});
