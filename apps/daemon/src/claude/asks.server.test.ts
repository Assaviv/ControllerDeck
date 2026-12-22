import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
