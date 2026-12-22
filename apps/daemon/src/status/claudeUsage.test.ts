import { readFileSync } from 'node:fs';
import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeUsageValue } from '@controllerdeck/protocol';
import { buildServer } from '../server.js';
import { connect, freePort } from '../test/helpers.js';
import type { DeckSocket } from '../ws/socket.js';
import {
  ClaudeUsage,
  AUTH_ARGS,
  parseAuth,
  parseUsage,
  USAGE_ARGS,
  usageEnv,
} from './claudeUsage.js';
import { StatusHub } from './hub.js';

// Recorded from Claude Code 2.1.336, with made-up numbers and nothing about the account. Its
// text says another number than the report, which must never be used.
const RECORDED = readFileSync(new URL('./fixtures/claude-usage.jsonl', import.meta.url), 'utf8');

type Json = Record<string, unknown>;
/** The recorded output with another `rate_limits`. */
const withRates = (rate_limits: unknown) =>
  RECORDED.split('\n')
    .map((l) => {
      if (!l.includes('usage_report')) return l;
      const o = JSON.parse(l) as { usage_report: Json };
      return JSON.stringify({ ...o, usage_report: { ...o.usage_report, rate_limits } });
    })
    .join('\n');
const NO_REPORT = RECORDED.replace('"usage_report"', '"something_else"');
const row = (o: Json = {}) => ({
  kind: 'session',
  group: 'session',
  percent: 10,
  resets_at: null,
  scope: null,
  severity: 'normal',
  is_active: false,
  ...o,
});

describe('parseUsage', () => {
  it('reads the recorded report', () => {
    expect(parseUsage(RECORDED)).toEqual({
      state: 'ok',
      limits: [
        {
          kind: 'session',
          group: 'session',
          percent: 37,
          resetsAt: Date.UTC(2030, 0, 1, 15),
          severity: 'normal',
          active: false,
        },
        {
          kind: 'weekly_all',
          group: 'weekly',
          percent: 82,
          resetsAt: Date.UTC(2030, 0, 4, 9),
          severity: 'warning',
          active: true,
        },
      ],
    });
  });

  it('never takes a number from the text when the report is missing', () => {
    expect(parseUsage(NO_REPORT)).toEqual({ state: 'ask-auth' });
  });

  it('takes new kinds as they come, with their label', () => {
    const scope = { model: { display_name: 'Some Model' }, surface: null };
    const r = parseUsage(
      withRates({ limits: [row({ kind: 'monthly_new', scope, severity: 'odd', extra: 1 })] }),
    );
    expect(r).toMatchObject({
      limits: [{ kind: 'monthly_new', label: 'Some Model', severity: 'odd' }],
    });
  });

  it('drops a bad row and keeps the others', () => {
    const limits = [row({ percent: 'lots' }), null, row({ kind: 'weekly_all' })];
    expect(parseUsage(withRates({ limits }))).toMatchObject({ limits: [{ kind: 'weekly_all' }] });
    expect(parseUsage(withRates({ limits: limits.slice(0, 2) }))).toMatchObject({
      state: 'failed',
    });
  });

  it('gives one window one reset time, and a bad time none', () => {
    const limits = [
      row({ resets_at: '2030-01-01T14:59:59.7+00:00' }),
      row({ resets_at: '2030-01-01T15:00:00.2+00:00' }),
      row({ resets_at: 'soon' }),
    ];
    const r = parseUsage(withRates({ limits })) as { limits: { resetsAt?: number }[] };
    const at = Date.UTC(2030, 0, 1, 15);
    expect(r.limits.map((l) => l.resetsAt)).toEqual([at, at, undefined]);
  });

  it('has credits only while they are switched on', () => {
    const extra = { monthly_limit: 5000, used_credits: 1250, utilization: 25, currency: 'USD' };
    const read = (is_enabled: boolean, limits: unknown[] = [row()]) =>
      parseUsage(withRates({ limits, extra_usage: { ...extra, is_enabled } }));
    expect(read(true)).toHaveProperty('credits', {
      used: 1250,
      limit: 5000,
      percent: 25,
      currency: 'USD',
    });
    expect(read(false)).not.toHaveProperty('credits');
    expect(read(true, [])).toMatchObject({ state: 'ok', limits: [] });
    expect(read(false, [])).toEqual({ state: 'no-limits' });
  });

  it('tells "not fetched" from "none"', () => {
    expect(parseUsage(withRates({ limits: null }))).toMatchObject({ state: 'failed' });
    expect(parseUsage(withRates(null))).toEqual({ state: 'ask-auth' });
  });

  it.each(['', 'oops', RECORDED.slice(0, 300), '{"usage_report":7}'])(
    'broken output fails (%#)',
    (out) => expect(parseUsage(out)).toMatchObject({ state: 'failed' }),
  );
});

describe('parseAuth', () => {
  it.each([
    [{ loggedIn: false, authMethod: 'none' }, 'signed-out'],
    [{ loggedIn: true, authMethod: 'api_key' }, 'no-limits'],
    [{ loggedIn: true, authMethod: 'claude.ai', email: 'a@example.com' }, 'failed'],
    [{}, 'failed'],
  ])('%o → %s', (out, state) => {
    const r = parseAuth(JSON.stringify(out));
    expect(r.state).toBe(state);
    expect(JSON.stringify(r)).not.toContain('example.com');
  });
});

it('usageEnv drops the variables of a session and keeps the login', () => {
  const env = usageEnv({
    PATH: '/bin',
    CLAUDECODE: '1',
    CLAUDE_CODE_SESSION_ID: 'x',
    CLAUDE_CODE_MESSAGING_TOKEN: 'x',
    CLAUDE_CONFIG_DIR: '/c',
    CLAUDE_CODE_OAUTH_TOKEN: 't',
    CLAUDE_CODE_USE_BEDROCK: '1',
    ANTHROPIC_API_KEY: 'k',
  });
  expect(Object.keys(env).sort()).toEqual([
    'ANTHROPIC_API_KEY',
    'CLAUDE_CODE_DISABLE_AUTO_MEMORY',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CONFIG_DIR',
    'PATH',
  ]);
});

const MIN = 60_000;
const KEYS = { keys: ['claude.usage' as const] };

describe('when it asks', () => {
  let active: boolean;
  let bin: string | undefined;
  let answers: Record<'usage' | 'auth', { stdout: string; ended?: 'timeout' }>;
  let usage: ClaudeUsage;
  let hub: StatusHub;
  let parallel: number;
  let maxParallel: number;
  const warn = vi.fn();
  /** Start times of the `/usage` calls, in minutes. */
  let calls: number[];
  const capture = vi.fn(async (_bin: string, args: readonly string[]) => {
    const kind = args === AUTH_ARGS ? 'auth' : 'usage';
    if (kind === 'usage') calls.push(Date.now() / MIN);
    maxParallel = Math.max(maxParallel, ++parallel);
    await new Promise((r) => setTimeout(r, 3000));
    parallel--;
    return answers[kind];
  });

  const phone = () => {
    const values: ClaudeUsageValue[] = [];
    const send = (s: string) => {
      const m = JSON.parse(s) as { type: string; value: unknown };
      expect(m.type).toBe('state.patch');
      values.push(ClaudeUsageValue.parse(m.value));
    };
    const socket = { readyState: 1, OPEN: 1, send } as unknown as DeckSocket;
    return {
      values,
      on: () => hub.subscribe({ type: 'state.subscribe', ...KEYS }, socket),
      off: () => hub.unsubscribe({ type: 'state.unsubscribe', ...KEYS }, socket),
    };
  };
  const pass = (minutes: number) => vi.advanceTimersByTimeAsync(minutes * MIN);

  beforeEach(async () => {
    vi.useFakeTimers({ now: 0, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    active = false;
    bin = '/bin/claude';
    answers = { usage: { stdout: RECORDED }, auth: { stdout: '{"loggedIn":false}' } };
    calls = [];
    parallel = maxParallel = 0;
    warn.mockClear();
    capture.mockClear();
    usage = new ClaudeUsage({
      findClaude: () => bin,
      cwd: await mkdtemp(join(tmpdir(), 'cd-usage-')),
      isActive: () => active,
      log: { warn },
      capture: capture as never,
    });
    hub = new StatusHub({
      providers: [usage.provider()],
      allowedGitDirs: () => new Set(),
      log: { warn },
    });
  });
  afterEach(async () => {
    hub.close();
    await vi.advanceTimersByTimeAsync(10_000);
    await usage.close();
    vi.useRealTimers();
  });
  const firstValue = async (p: { on: () => void }) => {
    p.on();
    await vi.advanceTimersByTimeAsync(0);
    expect(capture).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3000);
  };

  it('never starts claude without a phone', async () => {
    active = true;
    usage.turn('active');
    usage.turn('ended');
    await pass(600);
    expect(capture).not.toHaveBeenCalled();
  });

  it('ten tiles on two phones share one call and one value', async () => {
    const [a, b] = [phone(), phone()];
    for (let i = 0; i < 5; i++) b.on();
    for (let i = 0; i < 4; i++) a.on();
    await firstValue(a);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(a.values).toEqual([expect.objectContaining({ state: 'ok', at: 3000 })]);
    expect(b.values).toEqual(a.values);
  });

  it('phones that come and go get the last value, at most one call a minute, never two at once', async () => {
    active = true;
    const p = phone();
    p.on();
    await vi.advanceTimersByTimeAsync(0);
    for (let s = 0; s < 600; s++) {
      p.off();
      p.on();
      usage.turn('ended');
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(calls.length).toBeGreaterThan(5);
    calls.slice(1).forEach((t, i) => expect(t - calls[i]!).toBeGreaterThanOrEqual(1));
    expect(maxParallel).toBe(1);
  });

  it('a call that is running when the last phone leaves is used, and none follows', async () => {
    const p = phone();
    p.on();
    await vi.advanceTimersByTimeAsync(0);
    p.off();
    await pass(20);
    expect(calls).toHaveLength(1);
    p.on();
    expect(p.values).toEqual([expect.objectContaining({ state: 'ok', at: 3000 })]);
  });

  /** Runs until the next call and returns the minutes since `from`. */
  const nextCall = async (from: number, limit = 120) => {
    const n = calls.length;
    for (let s = 0; calls.length === n && s < limit * 60; s++) {
      await vi.advanceTimersByTimeAsync(1000);
    }
    const at = calls.at(-1)!;
    await vi.advanceTimersByTimeAsync(3000);
    return at - from;
  };

  it('asks every 30 minutes, and every 5 while a session is active', async () => {
    await firstValue(phone());
    const first = Date.now() / MIN;
    expect(await nextCall(first)).toBeCloseTo(30, 0);
    active = true;
    usage.turn('active');
    expect(await nextCall(Date.now() / MIN)).toBeCloseTo(5, 0);
  });

  it('asks shortly after a turn ends', async () => {
    await firstValue(phone());
    await pass(10);
    usage.turn('ended');
    expect(await nextCall(Date.now() / MIN)).toBeLessThan(0.2);
    // Once: the next one is a normal round.
    expect(await nextCall(Date.now() / MIN)).toBeCloseTo(30, 0);
  });

  it('asks right after a reset, once', async () => {
    const resets_at = new Date(10 * MIN).toISOString();
    answers.usage.stdout = withRates({ limits: [row({ resets_at })] });
    await firstValue(phone());
    expect(await nextCall(0)).toBeCloseTo(10.2, 0);
    // The report still names the old time.
    expect(await nextCall(Date.now() / MIN)).toBeCloseTo(30, 0);
  });

  it('waits 5, 15, 60, 60 minutes after failures and keeps the last value', async () => {
    const p = phone();
    await firstValue(p);
    answers.usage = { stdout: RECORDED, ended: 'timeout' };
    await nextCall(0);
    const gaps: number[] = [];
    for (let i = 0; i < 4; i++) {
      usage.turn('ended'); // doesn't shorten the wait
      gaps.push(Math.round(await nextCall(Date.now() / MIN)));
    }
    expect(gaps).toEqual([5, 15, 60, 60]);
    expect(p.values).toHaveLength(1);
    answers.usage = { stdout: RECORDED };
    await nextCall(0);
    expect(p.values).toHaveLength(2);
    expect(await nextCall(Date.now() / MIN)).toBeCloseTo(30, 0);
    expect(warn).toHaveBeenCalledWith({ reason: 'timeout' }, expect.any(String));
  });

  it.each([
    ['unavailable', 'oops', ''],
    ['signed-out', NO_REPORT, '{"loggedIn":false}'],
    ['no-limits', NO_REPORT, '{"loggedIn":true,"authMethod":"api_key"}'],
    ['unavailable', NO_REPORT, '{"loggedIn":true,"authMethod":"claude.ai"}'],
  ])('says %s', async (state, out, auth) => {
    answers = { usage: { stdout: out }, auth: { stdout: auth } };
    const p = phone();
    await firstValue(p);
    await vi.advanceTimersByTimeAsync(3000);
    expect(p.values).toEqual([{ state, at: expect.any(Number) as number }]);
  });

  it('says no-cli without a command, and notices when it is installed', async () => {
    bin = undefined;
    const p = phone();
    p.on();
    await vi.advanceTimersByTimeAsync(0);
    expect(p.values).toEqual([{ state: 'no-cli', at: 0 }]);
    expect(capture).not.toHaveBeenCalled();
    bin = '/bin/claude';
    await nextCall(0);
    expect(p.values.at(-1)).toMatchObject({ state: 'ok' });
  });
});

describe('with a fake claude on a real daemon', () => {
  const HOOK = { 'x-controllerdeck-hook': '', host: '' };

  /** A `claude` that notes its arguments, then runs `script`. */
  const start = async (script: string) => {
    const dir = await mkdtemp(join(tmpdir(), 'cd-claude-'));
    const bin = join(dir, 'claude');
    await writeFile(
      bin,
      `#!/bin/sh\nd='${dir}'\nprintf '%s\\n' "$PWD" "$@" >> "$d/calls"\n${script}\n`,
    );
    await chmod(bin, 0o755);
    await writeFile(join(dir, 'out'), RECORDED);
    const logs: string[] = [];
    const configDir = join(dir, 'config');
    const port = await freePort();
    const app = await buildServer({
      port,
      configDir,
      notify: async () => {},
      statusProviders: [],
      findClaude: () => bin,
      logger: { level: 'trace', stream: { write: (l: string) => void logs.push(l) } },
    });
    await app.listen({ host: '127.0.0.1', port });
    const c = await connect(port);
    c.send({ type: 'hello', v: 1, token: (await app.deck.devices.add('Pixel')).token });
    for (let i = 0; i < 3; i++) await c.next();
    c.send({ type: 'state.subscribe', ...KEYS });
    return { app, c, dir, configDir, port, logs };
  };

  it('sends the value, with the exact arguments, and logs nothing of it', async () => {
    const { app, c, dir, configDir, port, logs } = await start('cat "$d/out"');
    expect(await c.next()).toMatchObject({
      type: 'state.patch',
      key: 'claude.usage',
      value: { state: 'ok', limits: [{ percent: 37 }, { percent: 82 }] },
    });
    const noted = await readFile(join(dir, 'calls'), 'utf8');
    expect(noted).toBe([join(configDir, 'claude-usage'), ...USAGE_ARGS, ''].join('\n'));
    // The hook route reaches it: a session that starts working makes the next call sooner.
    const turn = vi.spyOn(ClaudeUsage.prototype, 'turn');
    const token = (await readFile(join(configDir, 'hook-token'), 'utf8')).trim();
    await app.inject({
      method: 'POST',
      url: '/hooks/claude',
      headers: { ...HOOK, 'x-controllerdeck-hook': token, host: `localhost:${port}` },
      payload: { hook_event_name: 'Stop', session_id: 's' },
    });
    expect(turn).toHaveBeenCalledWith('ended');
    turn.mockRestore();
    await app.close();
    expect(logs.join('')).not.toMatch(/rate_limits|weekly_all|resetsAt|"percent"/);
  });

  it('closing the daemon ends a running call and its children', async () => {
    const { app, dir } = await start(
      'sleep 60 & echo $! > "$d/pid.tmp"; mv "$d/pid.tmp" "$d/pid"; wait',
    );
    const pid = Number(await vi.waitFor(() => readFile(join(dir, 'pid'), 'utf8'), 5000));
    expect(() => process.kill(pid, 0)).not.toThrow();
    await app.close();
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
  });
});
