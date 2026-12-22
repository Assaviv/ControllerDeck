import { describe, expect, it } from 'vitest';
import {
  MAX_CLAUDE_SESSIONS,
  ClientMessage,
  ServerMessage,
  StateKey,
  StatusProps,
  gitDirsInConfig,
  stateKeyOf,
  stateValueSchema,
} from './index.js';

describe('state keys', () => {
  it('accepts fixed keys and git keys with an absolute folder only', () => {
    for (const k of ['sys.cpu', 'sys.mem', 'media.nowPlaying', 'volume', 'git:/home/me/repo'])
      expect(StateKey.safeParse(k).success, k).toBe(true);
    for (const k of [
      'clock',
      'window.active',
      'git:',
      'git:rel/dir',
      'git:/a/../b',
      'git:/a/',
      'nope',
    ])
      expect(StateKey.safeParse(k).success, k).toBe(false);
  });

  it('subscribe/unsubscribe/patch are protocol messages', () => {
    expect(ClientMessage.safeParse({ type: 'state.subscribe', keys: ['sys.cpu'] }).success).toBe(
      true,
    );
    expect(ClientMessage.safeParse({ type: 'state.unsubscribe', keys: ['volume'] }).success).toBe(
      true,
    );
    expect(ClientMessage.safeParse({ type: 'state.subscribe', keys: [] }).success).toBe(false);
    expect(
      ServerMessage.safeParse({ type: 'state.patch', key: 'sys.cpu', value: { percent: 12 } })
        .success,
    ).toBe(true);
  });

  it('values are checked per key', () => {
    expect(stateValueSchema('sys.cpu').safeParse({ percent: 50 }).success).toBe(true);
    expect(stateValueSchema('sys.cpu').safeParse({ percent: 500 }).success).toBe(false);
    expect(stateValueSchema('media.nowPlaying').safeParse(null).success).toBe(true);
    const git = stateValueSchema('git:/r');
    expect(git.safeParse({ branch: null, ahead: 0, behind: 0, changed: 2 }).success).toBe(true);
    expect(git.safeParse({ error: 'not a git repository' }).success).toBe(true);
  });

  it('a session with its name and times (09/06); each may be missing', () => {
    const schema = stateValueSchema('claude');
    const s = { sessionId: 's', state: 'working', project: 'p', message: '', at: 5 };
    const ok = (extra: object) => schema.safeParse({ sessions: [{ ...s, ...extra }] }).success;
    expect(ok({})).toBe(true);
    expect(ok({ title: 'x'.repeat(120), startedAt: 1, since: 2, quiet: true })).toBe(true);
    expect(ok({ title: 'x'.repeat(121) })).toBe(false);
    expect(ok({ title: '' })).toBe(false);
    expect(ok({ quiet: false })).toBe(false);
  });

  it('claude is a key with a capped, typed session list', () => {
    expect(StateKey.safeParse('claude').success).toBe(true);
    const schema = stateValueSchema('claude');
    const session = {
      sessionId: 's1',
      state: 'needs-input',
      project: 'ControllerDeck',
      message: 'Claude needs your permission to use Bash',
      at: 1,
    };
    expect(schema.safeParse({ sessions: [] }).success).toBe(true);
    expect(schema.safeParse({ sessions: [session] }).success).toBe(true);
    expect(schema.safeParse({ sessions: [{ ...session, state: 'idle' }] }).success).toBe(true);
    expect(schema.safeParse({ sessions: [{ ...session, state: 'asleep' }] }).success).toBe(false);
    expect(schema.safeParse({ sessions: [{ ...session, extra: 1 }] }).success).toBe(false);
    const details = {
      state: 'background',
      subagents: [{ id: 'a', type: 'Explore', state: 'running', startedAt: 1, quiet: true }],
      context: { tokens: 10, window: 100 },
      activity: { tool: 'Read', text: 'Reading x', since: 1 },
      background: { tasks: [{ type: 'shell' }], nextWakeupAt: 2 },
      tokens: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, since: 1 },
    };
    expect(schema.safeParse({ sessions: [{ ...session, ...details }] }).success).toBe(true);
    const odd = { ...details, context: { tokens: 10, percent: 10 } };
    expect(schema.safeParse({ sessions: [{ ...session, ...odd }] }).success).toBe(false);
    const many = Array.from({ length: MAX_CLAUDE_SESSIONS + 1 }, () => session);
    expect(schema.safeParse({ sessions: many }).success).toBe(false);
  });
});

describe('claude.usage', () => {
  const schema = stateValueSchema('claude.usage');
  const limit = { kind: 'session', group: 'session', percent: 37, severity: 'normal' };

  it('is a key with one shape per state', () => {
    expect(StateKey.safeParse('claude.usage').success).toBe(true);
    const ok = { state: 'ok', at: 1, limits: [{ ...limit, active: true }] };
    expect(schema.safeParse(ok).success).toBe(true);
    for (const state of ['signed-out', 'no-limits', 'unavailable', 'no-cli'])
      expect(schema.safeParse({ state, at: 1 }).success, state).toBe(true);
  });

  it('refuses anything else, such as an account name', () => {
    for (const v of [
      { state: 'ok', at: 1 },
      { state: 'no-cli', at: 1, email: 'a@example.com' },
      { state: 'ok', at: 1, limits: [{ ...limit, active: true, percent: -1 }] },
    ])
      expect(schema.safeParse(v).success).toBe(false);
  });
});

describe('status tile props', () => {
  it('git needs a repo and only git has one; format defaults to text', () => {
    expect(StatusProps.parse({ source: 'sys.cpu' })).toEqual({ source: 'sys.cpu', format: 'text' });
    expect(StatusProps.safeParse({ source: 'git' }).success).toBe(false);
    expect(StatusProps.safeParse({ source: 'clock', repo: '/r' }).success).toBe(false);
    expect(StatusProps.safeParse({ source: 'git', repo: '/r', x: 1 }).success).toBe(false);
  });

  it('maps a tile to the key it subscribes to', () => {
    expect(stateKeyOf(StatusProps.parse({ source: 'clock' }))).toBeNull();
    expect(stateKeyOf(StatusProps.parse({ source: 'window.active' }))).toBeNull();
    expect(stateKeyOf(StatusProps.parse({ source: 'volume' }))).toBe('volume');
    expect(stateKeyOf(StatusProps.parse({ source: 'claude' }))).toBe('claude');
    expect(stateKeyOf(StatusProps.parse({ source: 'git', repo: '/r' }))).toBe('git:/r');
  });

  it('collects the git folders a config allows', () => {
    const tile = (type: string, props: Record<string, unknown>) => ({ type, props });
    const config = {
      profiles: [
        {
          pages: [
            {
              tiles: [
                tile('status', { source: 'git', repo: '/a' }),
                tile('status', { source: 'sys.cpu' }),
                tile('button', { repo: '/nope' }),
              ],
            },
            { tiles: [tile('status', { source: 'git', repo: '/b' })] },
          ],
        },
      ],
    };
    expect([...gitDirsInConfig(config)]).toEqual(['/a', '/b']);
  });
});

describe('Claude tiles (09/03)', () => {
  const ok = (p: Record<string, unknown>) => StatusProps.safeParse(p).success;

  it('project only for one session, limit only for the usage', () => {
    expect(ok({ source: 'claude.context', project: 'Deck' })).toBe(true);
    expect(ok({ source: 'claude.usage', limit: 'tightest' })).toBe(true);
    expect(ok({ source: 'claude', project: 'Deck' })).toBe(false);
    expect(ok({ source: 'claude.usage', project: 'Deck' })).toBe(false);
    expect(ok({ source: 'claude.context', limit: 'week' })).toBe(false);
    expect(ok({ source: 'claude.context', project: '' })).toBe(false);
  });

  it('session sources read the present key, the usage has its own', () => {
    const key = (source: string) => stateKeyOf(StatusProps.parse({ source }));
    for (const s of ['context', 'agents', 'activity', 'tokens'])
      expect(key(`claude.${s}`)).toBe('claude');
    expect(key('claude.usage')).toBe('claude.usage');
  });
});
