import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from '../server.js';
import { connect, freePort, type TestClient } from '../test/helpers.js';

describe('claude.watch over the socket (09/05)', () => {
  let port: number;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let hookToken: string;
  const logs: string[] = [];

  beforeAll(async () => {
    const deckDir = await mkdtemp(join(tmpdir(), 'cd-deck-'));
    await writeFile(join(deckDir, 'index.html'), '<!doctype html>');
    const configDir = await mkdtemp(join(tmpdir(), 'cd-cfg-'));
    hookToken = 'hook-token-for-tests';
    await writeFile(join(configDir, 'hook-token'), hookToken);
    port = await freePort();
    app = await buildServer({
      port,
      deckDir,
      configDir,
      notify: async () => {},
      statusProviders: [],
      logger: { level: 'trace', stream: { write: (l: string) => void logs.push(l) } },
    });
    await app.listen({ host: '127.0.0.1', port });
  });
  afterAll(() => app.close());

  const nextOfType = async (c: TestClient, type: string) => {
    for (;;) {
      const m = await c.next();
      if (m.type === type) return m;
    }
  };
  const phone = async () => {
    const { token } = await app.deck.devices.add('Phone');
    const c = await connect(port);
    c.send({ type: 'hello', v: 1, token });
    await nextOfType(c, 'hello.ok');
    return c;
  };
  const hook = (body: unknown) =>
    fetch(`http://127.0.0.1:${port}/hooks/claude`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-controllerdeck-hook': hookToken },
      body: JSON.stringify(body),
    });
  const secret = `echo ${'s3cret '.repeat(300)}`;
  const request = {
    hook_event_name: 'PermissionRequest',
    session_id: 's1',
    cwd: '/x/proj',
    tool_name: 'Bash',
    tool_input: { command: secret },
  };

  it('needs a paired phone', async () => {
    const c = await connect(port);
    c.send({ type: 'claude.watch', sessionId: 's1' });
    expect(await c.closed).toBe(4401);
  });

  it('the complete request comes only through claude.watch, never with the status or the log', async () => {
    const c = await phone();
    const tile = await phone();
    const seen: string[] = [];
    tile.ws.on('message', (d: Buffer) => seen.push(d.toString()));
    tile.send({ type: 'state.subscribe', keys: ['claude'] });
    c.send({ type: 'claude.watch', sessionId: 's1' });
    expect(await nextOfType(c, 'claude.ask')).toMatchObject({ total: 0 });
    await hook(request);
    const m = await nextOfType(c, 'claude.ask');
    expect(JSON.stringify(m)).toContain(secret);
    await hook({ ...request, hook_event_name: 'PostToolUse' });
    expect(await nextOfType(c, 'claude.ask')).toMatchObject({ total: 0, ended: 'pc' });
    expect(seen.join()).toContain('needs-input');
    // The status has the shortened line only.
    expect(seen.join()).not.toContain(secret);
    expect(logs.join()).not.toContain('s3cret');
    c.ws.close();
    tile.ws.close();
  });

  it('a phone that closes its sheet or its connection gets nothing more', async () => {
    const c = await phone();
    c.send({ type: 'claude.watch', sessionId: 's1' });
    await nextOfType(c, 'claude.ask');
    const seen: string[] = [];
    c.ws.on('message', (d: Buffer) => seen.push(d.toString()));
    c.send({ type: 'claude.watch', sessionId: null });
    c.send({ type: 'devices.list' });
    await nextOfType(c, 'devices');
    await hook(request);
    c.send({ type: 'devices.list' });
    await nextOfType(c, 'devices');
    expect(seen.join()).not.toContain('claude.ask');
    c.ws.close();
  });
});

describe('answering from a phone (09/05)', () => {
  let port: number;
  let app: Awaited<ReturnType<typeof buildServer>>;
  let configDir: string;
  let code: string | undefined;
  let codeFor: string | undefined;
  const logs: string[] = [];
  const TOKEN = 'hook-token-for-tests';

  beforeAll(async () => {
    const deckDir = await mkdtemp(join(tmpdir(), 'cd-deck-'));
    await writeFile(join(deckDir, 'index.html'), '<!doctype html>');
    configDir = await mkdtemp(join(tmpdir(), 'cd-cfg-'));
    await writeFile(join(configDir, 'hook-token'), TOKEN);
    port = await freePort();
    app = await buildServer({
      port,
      deckDir,
      configDir,
      notify: async () => {},
      notifyAnswers: async (c, name) => {
        code = c;
        codeFor = name;
      },
      statusProviders: [],
      logger: { level: 'trace', stream: { write: (l: string) => void logs.push(l) } },
    });
    await app.listen({ host: '127.0.0.1', port });
  });
  afterAll(() => app.close());

  const open: TestClient[] = [];
  afterEach(async () => {
    for (const c of open.splice(0)) c.ws.close();
    for (const d of app.deck.devices.list()) await app.deck.revokeDevice(d.deviceId);
    await post('/hooks/claude', { ...request(), hook_event_name: 'Interrupt' });
  });

  const next = async (c: TestClient, type: string) => {
    for (;;) {
      const m = await c.next();
      if (m.type === type) return m;
    }
  };
  const connectPhone = async (token: string) => {
    const c = await connect(port);
    open.push(c);
    c.send({ type: 'hello', v: 1, token });
    await next(c, 'hello.ok');
    return c;
  };
  const phone = async (right = false) => {
    const d = await app.deck.devices.add('Phone');
    if (right) await app.deck.devices.setClaudeAnswers(d.deviceId, true);
    return { ...d, c: await connectPhone(d.token) };
  };
  const post = (path: string, body: unknown, headers = {}, signal?: AbortSignal) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-controllerdeck-hook': TOKEN, ...headers },
      body: JSON.stringify(body),
      signal,
    });
  const request = (command = 'ls', extra = {}) => ({
    hook_event_name: 'PermissionRequest',
    session_id: 's1',
    cwd: '/x/proj',
    tool_name: 'Bash',
    tool_input: { command },
    ...extra,
  });
  /** Both hooks, as Claude Code starts them; `answer` = what the waiting one gets. */
  const claudeAsks = async (body: unknown = request()) => {
    const answer = post('/hooks/claude/ask', body).then(async (r) => [r.status, await r.text()]);
    await post('/hooks/claude', body);
    return answer;
  };
  const shown = async (c: TestClient) => {
    for (;;) {
      const m = (await next(c, 'claude.ask')) as { ask?: { askId: string; answer?: string } };
      if (m.ask?.answer) return m.ask;
    }
  };
  const watch = (c: TestClient, sessionId = 's1') => c.send({ type: 'claude.watch', sessionId });
  const decision = (d: object) =>
    JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: d } });
  const NOTHING = [204, ''];

  it('allow, deny and a question, built by the daemon', async () => {
    const { c, deviceId } = await phone(true);
    watch(c);
    let hook = claudeAsks();
    let ask = await shown(c);
    expect(ask.answer).toBe('all');
    c.send({ type: 'claude.answer', askId: ask.askId, decision: 'allow' });
    expect(await hook).toEqual([200, decision({ behavior: 'allow' })]);
    expect(await next(c, 'claude.ask')).toMatchObject({ total: 0, ended: 'phone' });
    // Claude goes on, although the next event only comes when the command is done.
    expect(app.deck.claude.value().sessions[0]!.state).toBe('working');

    hook = claudeAsks(request('s3cret'));
    ask = await shown(c);
    c.send({ type: 'claude.answer', askId: ask.askId, decision: 'deny' });
    expect(await hook).toEqual([
      200,
      decision({ behavior: 'deny', message: 'Denied from the phone' }),
    ]);

    const questions = [{ question: 'Tea?', options: [{ label: 'Yes' }, { label: 'No' }] }];
    hook = claudeAsks({ ...request(), tool_name: 'AskUserQuestion', tool_input: { questions } });
    ask = await shown(c);
    // Not by "allow", which would let it through without an answer.
    c.send({ type: 'claude.answer', askId: ask.askId, decision: 'allow' });
    expect(await next(c, 'error')).toMatchObject({ code: 'ask_refused' });
    c.send({ type: 'claude.answer', askId: ask.askId, labels: [['Maybe']] });
    expect(await next(c, 'error')).toMatchObject({ code: 'ask_refused' });
    c.send({ type: 'claude.answer', askId: ask.askId, labels: [['No']] });
    expect(await hook).toEqual([
      200,
      decision({ behavior: 'allow', updatedInput: { questions, answers: { 'Tea?': 'No' } } }),
    ]);

    const record = logs
      .filter((l) => l.includes('answered from a phone'))
      .map((l) => JSON.parse(l));
    expect(record).toEqual([
      expect.objectContaining({ deviceId, tool: 'Bash', decision: 'allow' }),
      expect.objectContaining({ deviceId, tool: 'Bash', decision: 'deny' }),
      expect.objectContaining({ deviceId, tool: 'AskUserQuestion', decision: 'answer' }),
    ]);
    expect(logs.join()).not.toMatch(/s3cret|Tea\?/);
  });

  it('without the right: readable, not answerable, and no hook waits', async () => {
    const { c } = await phone();
    watch(c);
    expect(await claudeAsks()).toEqual(NOTHING);
    const m = await next(c, 'claude.ask');
    const m2 = m.ask ? m : await next(c, 'claude.ask');
    expect(m2).toMatchObject({ total: 1 });
    expect(m2).not.toHaveProperty('right');
    const { askId, answer } = m2.ask as { askId: string; answer?: string };
    expect(answer).toBeUndefined();
    c.send({ type: 'claude.answer', askId, decision: 'allow' });
    expect(await next(c, 'error')).toMatchObject({ code: 'ask_not_allowed' });
  });

  it('another phone’s right doesn’t help', async () => {
    const a = await phone(true);
    const b = await phone();
    watch(a.c);
    watch(b.c);
    const hook = claudeAsks();
    const { askId } = await shown(a.c);
    b.c.send({ type: 'claude.answer', askId, decision: 'allow' });
    expect(await next(b.c, 'error')).toMatchObject({ code: 'ask_not_allowed' });
    a.c.send({ type: 'claude.answer', askId, decision: 'deny' });
    expect((await hook)[1]).toContain('deny');
  });

  it('twice, late, for another id, or with the sheet closed: nothing', async () => {
    const { c } = await phone(true);
    watch(c);
    const hook = claudeAsks();
    const { askId } = await shown(c);
    const closed = async (msg: object) => {
      c.send({ type: 'claude.answer', askId, decision: 'allow', ...msg });
      expect(await next(c, 'error')).toMatchObject({ code: 'ask_closed' });
    };
    await closed({ askId: 'other' });
    watch(c, 's2');
    await closed({});
    watch(c);
    await shown(c);
    c.send({ type: 'claude.answer', askId, decision: 'deny' });
    await closed({});
    expect((await hook)[1]).toContain('deny');
  });

  it('answered on the PC: the hook is let go, and the phone’s answer is refused', async () => {
    const { c } = await phone(true);
    watch(c);
    const hook = claudeAsks();
    const { askId } = await shown(c);
    await post('/hooks/claude', { ...request(), hook_event_name: 'PostToolUse' });
    expect(await hook).toEqual(NOTHING);
    expect(await next(c, 'claude.ask')).toMatchObject({ total: 0, ended: 'pc' });
    c.send({ type: 'claude.answer', askId, decision: 'allow' });
    expect(await next(c, 'error')).toMatchObject({ code: 'ask_closed' });
  });

  it('a hook that is gone: still readable, not answerable', async () => {
    const { c } = await phone(true);
    watch(c);
    const gone = new AbortController();
    const hook = post('/hooks/claude/ask', request(), {}, gone.signal).catch(() => 'aborted');
    const { askId } = await shown(c);
    gone.abort();
    expect(await hook).toBe('aborted');
    const m = await next(c, 'claude.ask');
    expect(m).toMatchObject({ total: 1, ask: { askId } });
    expect(m.ask).not.toHaveProperty('answer');
    c.send({ type: 'claude.answer', askId, decision: 'allow' });
    expect(await next(c, 'error')).toMatchObject({ code: 'ask_closed' });
  });

  it('losing the right, or the pairing, in the middle', async () => {
    const a = await phone(true);
    const b = await phone(true);
    watch(a.c);
    let hook = claudeAsks();
    const { askId } = await shown(a.c);
    // Any phone can take it away, without a code.
    b.c.send({ type: 'claude.answers.off', deviceId: a.deviceId });
    await next(b.c, 'devices');
    a.c.send({ type: 'claude.answer', askId, decision: 'allow' });
    expect(await next(a.c, 'error')).toMatchObject({ code: 'ask_not_allowed' });
    // The last phone that could answer is revoked: the hook ends.
    await app.deck.revokeDevice(b.deviceId);
    expect(await hook).toEqual(NOTHING);
    await post('/hooks/claude', { ...request(), hook_event_name: 'Stop' });

    const d = await phone(true);
    watch(d.c);
    hook = claudeAsks();
    const again = await shown(d.c);
    // The answer is already on its way when the phone is revoked.
    const revoked = app.deck.revokeDevice(d.deviceId);
    d.c.send({ type: 'claude.answer', askId: again.askId, decision: 'allow' });
    await revoked;
    expect(await hook).toEqual(NOTHING);
  });

  it('cut, or a kind that only the PC may allow: "Deny" only', async () => {
    const { c } = await phone(true);
    watch(c);
    for (const body of [
      request('x'.repeat(4001)),
      request('', { tool_name: 'ExitPlanMode', tool_input: { plan: 'p' } }),
    ]) {
      const hook = claudeAsks(body);
      const ask = await shown(c);
      expect(ask.answer).toBe('deny');
      c.send({ type: 'claude.answer', askId: ask.askId, decision: 'allow' });
      expect(await next(c, 'error')).toMatchObject({ code: 'ask_refused' });
      c.send({ type: 'claude.answer', askId: ask.askId, decision: 'deny' });
      expect((await hook)[1]).toContain('deny');
    }
  });

  it('the hook route: only with the token, only for permission requests, never from a page', async () => {
    await phone(true);
    const status = async (body: unknown, headers = {}) =>
      (await post('/hooks/claude/ask', body, headers)).status;
    expect(await status(request(), { 'x-controllerdeck-hook': 'no' })).toBe(401);
    expect(await status(request(), { origin: 'https://evil.example' })).toBe(403);
    expect(await status({ ...request(), hook_event_name: 'PreToolUse' })).toBe(400);
    // `dontAsk`: nobody is asked.
    expect(await status(request('ls', { permission_mode: 'dontAsk' }))).toBe(204);
  });

  it('the server can stop while a hook waits', async () => {
    const p = await freePort();
    const dir = await mkdtemp(join(tmpdir(), 'cd-cfg-'));
    const other = await buildServer({
      port: p,
      configDir: dir,
      notify: async () => {},
      statusProviders: [],
    });
    const { deviceId } = await other.deck.devices.add('P');
    await other.deck.devices.setClaudeAnswers(deviceId, true);
    other.deck.sockets.set(deviceId, new Set([{} as never]));
    await other.listen({ host: '127.0.0.1', port: p });
    const token = (await readFile(join(dir, 'hook-token'), 'utf8')).trim();
    const waiting = fetch(`http://127.0.0.1:${p}/hooks/claude/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-controllerdeck-hook': token },
      body: JSON.stringify(request()),
    });
    await new Promise((r) => setTimeout(r, 200));
    other.deck.sockets.clear();
    await other.close();
    expect((await waiting).status).toBe(204);
  });

  // ---------- Getting the right ----------

  const mine = (m: Record<string, unknown>) =>
    (m.devices as { current: boolean; claudeAnswers?: boolean }[]).find((d) => d.current)!;

  it('needs the code shown on the PC; is saved for that phone, and gone when it is revoked', async () => {
    const a = await phone();
    const b = await phone();
    a.c.send({ type: 'claude.answers.request' });
    a.c.send({ type: 'claude.answers.confirm', code: '000000' });
    // (One in a million: the code really is 000000.)
    expect(await next(a.c, 'error')).toMatchObject({
      code: 'answers_wrong_code',
      message: '4 attempts left',
    });
    expect(codeFor).toBe('Phone');
    // The code is good only on the connection that asked for it.
    b.c.send({ type: 'claude.answers.confirm', code });
    expect(await next(b.c, 'error')).toMatchObject({ code: 'answers_none' });
    a.c.send({ type: 'claude.answers.confirm', code });
    expect(mine(await next(a.c, 'devices')).claudeAnswers).toBe(true);
    expect(app.deck.devices.mayAnswerClaude(b.deviceId)).toBe(false);
    const file = async () => JSON.parse(await readFile(join(configDir, 'devices.json'), 'utf8'));
    expect((await file()).devices).toEqual([
      expect.objectContaining({ deviceId: a.deviceId, claudeAnswers: true }),
      expect.not.objectContaining({ claudeAnswers: true }),
    ]);
    // A code works once.
    a.c.send({ type: 'claude.answers.off', deviceId: a.deviceId });
    await next(a.c, 'devices');
    a.c.send({ type: 'claude.answers.confirm', code });
    expect(await next(a.c, 'error')).toMatchObject({ code: 'answers_none' });
    await app.deck.revokeDevice(a.deviceId);
    expect(app.deck.devices.mayAnswerClaude(a.deviceId)).toBe(false);
    expect(JSON.stringify(await file())).not.toContain('claudeAnswers');
  });

  it('no other message gives it', async () => {
    const { c, deviceId, token } = await phone();
    const config = app.config.get();
    c.send({
      type: 'config.put',
      expectedRev: config.rev,
      config: { ...config, settings: { ...config.settings, claudeAnswers: true } },
    });
    expect((await next(c, 'config.invalid')).error).toBeTruthy();
    c.send({
      type: 'config.put',
      expectedRev: config.rev,
      config: { ...config, claudeAnswers: true, devices: [{ deviceId, claudeAnswers: true }] },
    });
    await next(c, 'config.invalid');
    // Pairing has a code of its own, which is worth nothing here.
    c.send({ type: 'claude.answers.confirm', code: '123456' });
    expect(await next(c, 'error')).toMatchObject({ code: 'answers_none' });
    expect(app.deck.devices.mayAnswerClaude(deviceId)).toBe(false);
    // Unknown fields and messages close the connection.
    for (const msg of [
      { type: 'claude.answers.on', deviceId },
      { type: 'claude.answers.confirm', code: '123456', deviceId },
      { type: 'claude.answers.off', deviceId, on: true },
      { type: 'hello', v: 1, token, claudeAnswers: true },
      { type: 'claude.answer', askId: 'x', decision: 'allow', updatedPermissions: [] },
      { type: 'claude.answer', askId: 'x', decision: 'allow', labels: [] },
      { type: 'claude.answer', askId: 'x' },
    ]) {
      const x = await connectPhone(token);
      x.send(msg);
      expect(await x.closed).toBe(1008);
    }
    expect(app.deck.devices.mayAnswerClaude(deviceId)).toBe(false);
  });

  it('needs a paired phone', async () => {
    for (const msg of [
      { type: 'claude.answers.request' },
      { type: 'claude.answers.confirm', code: '123456' },
      { type: 'claude.answers.off', deviceId: 'x' },
      { type: 'claude.answer', askId: 'x', decision: 'allow' },
    ]) {
      code = undefined;
      const c = await connect(port);
      c.send(msg);
      expect(await c.closed).toBe(4401);
      expect(code).toBeUndefined();
    }
  });

  // Last: it blocks new codes for 2 minutes.
  it('five wrong codes in all, over requests and connections; then a pause', async () => {
    const { c, deviceId, token } = await phone();
    const wrong = async (x: TestClient) => {
      x.send({ type: 'claude.answers.request' });
      // Any but the right one.
      x.send({ type: 'devices.list' });
      await next(x, 'devices');
      x.send({ type: 'claude.answers.confirm', code: code === '111111' ? '222222' : '111111' });
      return (await next(x, 'error')).code;
    };
    for (let i = 0; i < 3; i++) expect(await wrong(c)).toBe('answers_wrong_code');
    c.ws.close();
    await c.closed;
    const again = await connectPhone(token);
    expect(await wrong(again)).toBe('answers_wrong_code');
    expect(await wrong(again)).toBe('answers_cancelled');
    again.send({ type: 'claude.answers.request' });
    expect(await next(again, 'error')).toMatchObject({ code: 'answers_busy' });
    again.send({ type: 'claude.answers.confirm', code });
    expect(await next(again, 'error')).toMatchObject({ code: 'answers_none' });
    expect(app.deck.devices.mayAnswerClaude(deviceId)).toBe(false);
  });
});
