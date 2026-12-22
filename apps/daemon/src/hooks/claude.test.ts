import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from '../server.js';
import { connect, freePort } from '../test/helpers.js';
import { HOOK_BODY_LIMIT, loadHookToken, tokenMatches } from './claude.js';

// Never listens on 7420: inject uses no socket, and the WebSocket test takes a free port.
const PORT = 7420;
const HOST = `127.0.0.1:${PORT}`;

let deckDir: string;
beforeAll(async () => {
  deckDir = await mkdtemp(join(tmpdir(), 'cd-deck-'));
  await writeFile(join(deckDir, 'index.html'), '<!doctype html>');
});

const newServer = async (port = PORT) => {
  const configDir = await mkdtemp(join(tmpdir(), 'cd-cfg-'));
  const app = await buildServer({
    port,
    deckDir,
    configDir,
    notify: async () => {},
    statusProviders: [],
  });
  const token = (await readFile(join(configDir, 'hook-token'), 'utf8')).trim();
  return { app, token, configDir };
};

describe('hook token', () => {
  it('is created once with mode 0600 and then reused', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cd-tok-'));
    const a = await loadHookToken(dir);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await stat(join(dir, 'hook-token'))).mode & 0o777).toBe(0o600);
    expect(await loadHookToken(dir)).toBe(a);
  });

  it('an empty file is replaced', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cd-tok-'));
    await writeFile(join(dir, 'hook-token'), '\n');
    expect(await loadHookToken(dir)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('compares only equal non-empty strings', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true);
    expect(tokenMatches('abd', 'abc')).toBe(false);
    expect(tokenMatches('abcd', 'abc')).toBe(false);
    expect(tokenMatches('', 'abc')).toBe(false);
    expect(tokenMatches(['abc'], 'abc')).toBe(false);
    expect(tokenMatches(undefined, 'abc')).toBe(false);
  });
});

describe('POST /hooks/claude', () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let token: string;
  beforeAll(async () => {
    ({ app, token } = await newServer());
  });
  afterAll(() => app.close());

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: '/hooks/claude',
      headers: {
        host: HOST,
        'content-type': 'application/json',
        'x-controllerdeck-hook': token,
        ...headers,
      },
      payload: typeof body === 'string' ? body : JSON.stringify(body),
    });

  const stop = { hook_event_name: 'Stop', session_id: 'abc', cwd: '/home/me/proj' };

  it('401 without the token or with a wrong one', async () => {
    const before = app.deck.claude.value();
    for (const h of [{ 'x-controllerdeck-hook': '' }, { 'x-controllerdeck-hook': 'nope' }]) {
      const res = await post(stop, h);
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: 'unauthorized' });
    }
    expect(app.deck.claude.value()).toEqual(before);
  });

  it('403 for a foreign Host or Origin, even with the token', async () => {
    expect((await post(stop, { host: 'evil.com' })).statusCode).toBe(403);
    expect((await post(stop, { host: 'localhost:7421' })).statusCode).toBe(403);
    expect((await post(stop, { origin: 'https://evil.com' })).statusCode).toBe(403);
  });

  it('maps events to session state, 204 for every accepted body', async () => {
    let res = await post({ ...stop, hook_event_name: 'UserPromptSubmit', prompt: 'x' });
    expect(res.statusCode).toBe(204);
    expect(app.deck.claude.value().sessions[0]).toMatchObject({
      sessionId: 'abc',
      state: 'working',
      project: 'proj',
    });
    res = await post({ ...stop, hook_event_name: 'Notification', message: 'Needs permission' });
    expect(res.statusCode).toBe(204);
    expect(app.deck.claude.value().sessions[0]).toMatchObject({
      state: 'needs-input',
      message: 'Needs permission',
    });
    expect((await post(stop)).statusCode).toBe(204);
    expect(app.deck.claude.value().sessions[0]!.state).toBe('done');
    // Events that say nothing about the state are accepted; only the last one's time moves.
    const before = app.deck.claude.value();
    expect((await post({ ...stop, hook_event_name: 'PreToolUse' })).statusCode).toBe(204);
    expect(app.deck.claude.value()).toEqual({
      sessions: [{ ...before.sessions[0], at: expect.any(Number) }],
    });
  });

  it('a PermissionRequest with any tool_input shape is accepted and attaches a detail', async () => {
    for (const tool_input of [null, 'str', [1], { command: { nested: true } }]) {
      const res = await post({
        ...stop,
        hook_event_name: 'PermissionRequest',
        tool_name: 'Bash',
        tool_input,
      });
      expect(res.statusCode).toBe(204);
    }
    await post({
      ...stop,
      hook_event_name: 'PermissionRequest',
      tool_name: 'Bash',
      tool_input: { command: 'npm test' },
    });
    expect(app.deck.claude.value().sessions[0]).toMatchObject({
      state: 'needs-input',
      detail: { kind: 'permission', tool: 'Bash', summary: 'npm test' },
    });
  });

  it('400 for a body without the needed fields or bad JSON', async () => {
    expect((await post({ hook_event_name: 'Stop' })).statusCode).toBe(400);
    expect((await post('{nope')).statusCode).toBe(400);
  });

  it('accepts a large tool call; 413 past 1 MiB, and 401 before the size matters', async () => {
    const write = (bytes: number) => ({
      ...stop,
      hook_event_name: 'PermissionRequest',
      tool_name: 'Write',
      tool_input: { file_path: '/a/big.txt', content: 'x'.repeat(bytes) },
    });
    expect((await post(write(500 * 1024))).statusCode).toBe(204);
    expect(app.deck.claude.value().sessions[0]!.detail).toMatchObject({ summary: '/a/big.txt' });
    expect((await post(write(HOOK_BODY_LIMIT))).statusCode).toBe(413);
    const res = await post(write(HOOK_BODY_LIMIT), { 'x-controllerdeck-hook': 'nope' });
    expect(res.statusCode).toBe(401);
  });

  it('uses the time the hook started to ignore a late activity', async () => {
    const at = (t: number) => ({ 'x-controllerdeck-sent': String(t) });
    const read = (file_path: string) => ({
      ...stop,
      session_id: 'order',
      hook_event_name: 'PreToolUse',
      tool_name: 'Read',
      tool_input: { file_path },
    });
    const activity = () => app.deck.claude.value().sessions[0]!.activity?.text;
    await post(read('/a/new'), at(2000));
    await post(read('/a/old'), at(1000));
    expect(activity()).toBe('Reading new');
    // An older hook script sends no time: the arrival counts.
    await post(read('/a/plain'), at(NaN));
    expect(activity()).toBe('Reading plain');
  });
});

describe('privacy', () => {
  it('no text of a hook reaches the log', async () => {
    const lines: string[] = [];
    const configDir = await mkdtemp(join(tmpdir(), 'cd-cfg-'));
    const app = await buildServer({
      port: PORT,
      deckDir,
      configDir,
      notify: async () => {},
      statusProviders: [],
      logger: { level: 'trace', stream: { write: (l: string) => void lines.push(l) } },
    });
    const token = (await readFile(join(configDir, 'hook-token'), 'utf8')).trim();
    const post = (payload: string) =>
      app.inject({
        method: 'POST',
        url: '/hooks/claude',
        headers: { host: HOST, 'content-type': 'application/json', 'x-controllerdeck-hook': token },
        payload,
      });
    const body = {
      session_id: 's',
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'SECRET' },
      tool_response: 'SECRET',
      transcript_path: '/tmp/SECRET.jsonl',
      prompt: 'SECRET',
    };
    expect((await post(JSON.stringify(body))).statusCode).toBe(204);
    expect((await post('SECRET not json')).statusCode).toBe(400);
    expect((await post(JSON.stringify({ prompt: 'SECRET' }))).statusCode).toBe(400);
    await app.close();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('')).not.toContain('SECRET');
  });
});

describe('claude state over a real WebSocket', () => {
  let port: number;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let hookToken: string;
  beforeAll(async () => {
    port = await freePort();
    ({ app, token: hookToken } = await newServer(port));
    await app.listen({ host: '127.0.0.1', port });
  });
  afterAll(() => app.close());

  const hook = (body: unknown) =>
    fetch(`http://127.0.0.1:${port}/hooks/claude`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-controllerdeck-hook': hookToken },
      body: JSON.stringify(body),
    });

  it('a later subscriber sees the latest state, then live changes', async () => {
    expect(
      (await hook({ hook_event_name: 'Notification', session_id: 's', message: 'Waiting' })).status,
    ).toBe(204);

    const deviceToken = (await app.deck.devices.add('Pixel')).token;
    const c = await connect(port);
    c.send({ type: 'hello', v: 1, token: deviceToken });
    expect(await c.next()).toMatchObject({ type: 'hello.ok' });
    expect(await c.next()).toMatchObject({ type: 'catalog' });
    expect(await c.next()).toMatchObject({ type: 'context' });
    c.send({ type: 'state.subscribe', keys: ['claude'] });
    expect(await c.next()).toMatchObject({
      type: 'state.patch',
      key: 'claude',
      value: { sessions: [{ sessionId: 's', state: 'needs-input', message: 'Waiting' }] },
    });

    await hook({ hook_event_name: 'Stop', session_id: 's' });
    expect(await c.next()).toMatchObject({
      type: 'state.patch',
      key: 'claude',
      value: { sessions: [{ sessionId: 's', state: 'done', message: '' }] },
    });
    c.ws.close();
  });
});
