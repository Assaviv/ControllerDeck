import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { buildServer } from '../server.js';
import { freePort } from '../test/helpers.js';

// The shell half of 05/03, run for real against temp folders only: a temp HOME for the
// scripts, a temp settings file, and a daemon on a free port (never 7420).

const HOOKS = fileURLToPath(new URL('../../../../scripts/hooks/', import.meta.url));
const HOOK = join(HOOKS, 'claude-hook.sh');
const ASK = join(HOOKS, 'claude-ask.sh');
const INSTALL = join(HOOKS, 'install-claude-hooks.sh');

const tmp = (p: string) => mkdtemp(join(tmpdir(), p));

/** Runs a script with only the env it needs (no XDG_CONFIG_HOME: HOME decides). Async, so
 * a daemon in this process can answer it. */
function run(
  script: string,
  args: string[],
  env: Record<string, string>,
  input = '',
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/bash', [script, ...args], {
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...env },
      timeout: 10_000,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

const STOP = JSON.stringify({ hook_event_name: 'Stop', session_id: 's1', cwd: '/x/proj' });

describe('claude-hook.sh', () => {
  it('exits 0 silently without a token file', async () => {
    const home = await tmp('cd-home-');
    const r = await run(
      HOOK,
      [],
      { HOME: home, CONTROLLERDECK_PORT: String(await freePort()) },
      STOP,
    );
    expect(r).toEqual({ code: 0, stdout: '', stderr: '' });
  });

  it('exits 0 silently when the daemon is down', async () => {
    const home = await tmp('cd-home-');
    await mkdir(join(home, '.config/controllerdeck'), { recursive: true });
    await writeFile(join(home, '.config/controllerdeck/hook-token'), 'tok\n');
    const r = await run(
      HOOK,
      [],
      { HOME: home, CONTROLLERDECK_PORT: String(await freePort()) },
      STOP,
    );
    expect(r).toEqual({ code: 0, stdout: '', stderr: '' });
  });

  it('exits 0 without curl on PATH', async () => {
    const home = await tmp('cd-home-');
    await mkdir(join(home, '.config/controllerdeck'), { recursive: true });
    await writeFile(join(home, '.config/controllerdeck/hook-token'), 'tok\n');
    const bin = await tmp('cd-bin-');
    for (const tool of ['cat', 'head']) await symlink(`/usr/bin/${tool}`, join(bin, tool));
    const r = await run(HOOK, [], { HOME: home, PATH: bin }, STOP);
    expect(r).toEqual({ code: 0, stdout: '', stderr: '' });
  });

  it('delivers the event to a running daemon with the token', async () => {
    const home = await tmp('cd-home-');
    const deckDir = await tmp('cd-deck-');
    await writeFile(join(deckDir, 'index.html'), '<!doctype html>');
    const port = await freePort();
    // The daemon writes the token where the hook looks for it under this HOME.
    const app = await buildServer({
      port,
      deckDir,
      configDir: join(home, '.config/controllerdeck'),
      notify: async () => {},
      statusProviders: [],
    });
    await app.listen({ host: '127.0.0.1', port });
    try {
      const r = await run(HOOK, [], { HOME: home, CONTROLLERDECK_PORT: String(port) }, STOP);
      expect(r).toEqual({ code: 0, stdout: '', stderr: '' });
      expect(app.deck.claude.value().sessions).toEqual([
        expect.objectContaining({ sessionId: 's1', state: 'done', project: 'proj' }),
      ]);
      // The time the script started goes along (with a comma as the decimal sign too).
      const sent = vi.spyOn(app.deck.claude, 'handle');
      const before = Date.now();
      const env = { HOME: home, CONTROLLERDECK_PORT: String(port), LC_ALL: 'de_DE.UTF-8' };
      await run(HOOK, [], env, STOP);
      const at = sent.mock.lastCall![1]!;
      expect(at).toBeGreaterThanOrEqual(before);
      expect(at).toBeLessThanOrEqual(Date.now());
    } finally {
      await app.close();
    }
  });
});

describe('claude-ask.sh (09/05)', () => {
  const SILENT = { code: 0, stdout: '', stderr: '' };
  const REQUEST = JSON.stringify({
    hook_event_name: 'PermissionRequest',
    session_id: 's1',
    tool_name: 'Bash',
    tool_input: { command: 'ls' },
  });
  const homeWithToken = async () => {
    const home = await tmp('cd-home-');
    await mkdir(join(home, '.config/controllerdeck'), { recursive: true });
    await writeFile(join(home, '.config/controllerdeck/hook-token'), 'tok\n');
    return home;
  };
  const ask = (home: string, port: number, entry = 'cli', extra = {}) =>
    run(
      ASK,
      [],
      { HOME: home, CONTROLLERDECK_PORT: String(port), CLAUDE_CODE_ENTRYPOINT: entry, ...extra },
      REQUEST,
    );
  /** Something in the daemon's place. */
  const server = async (answer: (req: IncomingMessage, res: ServerResponse) => void) => {
    const s = createServer((req, res) => req.resume().on('end', () => answer(req, res)));
    const port = await freePort();
    await new Promise<void>((r) => s.listen(port, '127.0.0.1', r));
    return { port, close: () => (s.closeAllConnections(), s.close()) };
  };
  const ALLOW =
    '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}';

  it('is silent without a daemon, and without a token', async () => {
    expect(await ask(await homeWithToken(), await freePort())).toEqual(SILENT);
    expect(await ask(await tmp('cd-home-'), await freePort())).toEqual(SILENT);
  });

  it('prints the daemon’s answer, and only that shape', async () => {
    let status = 200;
    let body = ALLOW;
    let calls = 0;
    const s = await server((_req, res) => {
      calls++;
      res.writeHead(status).end(body);
    });
    const home = await homeWithToken();
    expect(await ask(home, s.port)).toEqual({ ...SILENT, stdout: `${ALLOW}\n` });
    for (const bad of ['', 'allow', '{}', ALLOW.slice(0, -2), `x${ALLOW}`]) {
      body = bad;
      expect(await ask(home, s.port)).toEqual(SILENT);
    }
    body = ALLOW;
    status = 500;
    expect(await ask(home, s.port)).toEqual(SILENT);
    // `claude -p` and other programs would be held up.
    calls = 0;
    expect(await ask(home, s.port, 'sdk-cli')).toEqual(SILENT);
    expect(await ask(home, s.port, '')).toEqual(SILENT);
    expect(calls).toBe(0);
    s.close();
  });

  it('is silent when the daemon goes away in the middle', async () => {
    const s = await server((req) => req.socket.destroy());
    expect(await ask(await homeWithToken(), s.port)).toEqual(SILENT);
    s.close();
    const half = await server((_req, res) => {
      res.writeHead(200, { 'content-length': '500' });
      res.write(ALLOW, () => res.destroy());
    });
    expect(await ask(await homeWithToken(), half.port)).toEqual(SILENT);
    half.close();
  });

  it('is over at once while no phone may answer', async () => {
    const home = await tmp('cd-home-');
    const deckDir = await tmp('cd-deck-');
    await writeFile(join(deckDir, 'index.html'), '<!doctype html>');
    const port = await freePort();
    const app = await buildServer({
      port,
      deckDir,
      configDir: join(home, '.config/controllerdeck'),
      notify: async () => {},
      statusProviders: [],
    });
    await app.listen({ host: '127.0.0.1', port });
    try {
      const before = Date.now();
      expect(await ask(home, port)).toEqual(SILENT);
      expect(Date.now() - before).toBeLessThan(1500);
    } finally {
      await app.close();
    }
  });
});

describe('install-claude-hooks.sh', () => {
  const CMD = '/repo/scripts/hooks/claude-hook.sh';
  const askOf = (cmd: string) => cmd.replace('claude-hook', 'claude-ask');
  const EVENTS = [
    'Notification',
    'Stop',
    'UserPromptSubmit',
    'Interrupt',
    'SessionEnd',
    'PostToolUse',
    'PostToolUseFailure',
    'StopFailure',
    'SessionStart',
    'SubagentStart',
    'SubagentStop',
    'PreCompact',
    'PostCompact',
    'PostModelSwitch',
  ];

  const setup = async (content?: string) => {
    const home = await tmp('cd-home-');
    const dir = join(home, '.claude');
    await mkdir(dir);
    const file = join(dir, 'settings.json');
    if (content !== undefined) await writeFile(file, content);
    const install = (cmd = CMD) => run(INSTALL, [file, cmd, askOf(cmd)], { HOME: home });
    const read = async () => JSON.parse(await readFile(file, 'utf8'));
    const backups = async () =>
      (await readdir(dir)).filter((f) => f.startsWith('settings.json.controllerdeck-bak.'));
    return { file, install, read, backups };
  };

  const ours = (cmd = CMD) => ({ hooks: [{ type: 'command', command: cmd }] });
  const permission = (cmd = CMD) => [ours(cmd), ours(askOf(cmd))];
  /** Both PreToolUse entries: the question, and every tool in the background. */
  const asks = (cmd = CMD) => [
    { matcher: 'AskUserQuestion', ...ours(cmd) },
    { hooks: [{ type: 'command', command: cmd, async: true }] },
  ];

  it('adds one entry per event, keeps the rest of the file, and is idempotent', async () => {
    const original = {
      model: 'opus',
      hooks: {
        Stop: [{ hooks: [{ type: 'command', command: 'notify-send done' }] }],
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'x' }] }],
      },
    };
    const s = await setup(JSON.stringify(original));
    expect((await s.install()).code).toBe(0);
    const after = await s.read();
    expect(after.model).toBe('opus');
    // The user's Bash matcher is kept; ours are separate entries.
    expect(after.hooks.PreToolUse).toEqual([...original.hooks.PreToolUse, ...asks()]);
    expect(after.hooks.Stop).toEqual([...original.hooks.Stop, ours()]);
    expect(after.hooks.Notification).toEqual([ours()]);
    expect(after.hooks.UserPromptSubmit).toEqual([ours()]);
    // The backup is the untouched original.
    const [backup] = await s.backups();
    expect(JSON.parse(await readFile(join(s.file, '..', backup!), 'utf8'))).toEqual(original);

    const again = await s.install();
    expect(again.code).toBe(0);
    expect(again.stdout).toContain('already set');
    expect(await s.read()).toEqual(after);
    expect(await s.backups()).toHaveLength(1);
  });

  it('updates a moved checkout in place instead of adding a second entry', async () => {
    const s = await setup('{}');
    await s.install();
    expect((await s.install('/moved/scripts/hooks/claude-hook.sh')).code).toBe(0);
    const after = await s.read();
    for (const e of EVENTS)
      expect(after.hooks[e]).toEqual([ours('/moved/scripts/hooks/claude-hook.sh')]);
    expect(after.hooks.PreToolUse).toEqual(asks('/moved/scripts/hooks/claude-hook.sh'));
    expect(after.hooks.PermissionRequest).toEqual(
      permission('/moved/scripts/hooks/claude-hook.sh'),
    );
  });

  it('fixes the matcher of an existing PreToolUse entry of ours instead of adding one', async () => {
    const s = await setup(JSON.stringify({ hooks: { PreToolUse: [ours()] } }));
    expect((await s.install()).code).toBe(0);
    expect((await s.read()).hooks.PreToolUse).toEqual(asks());
  });

  it('adds the waiting hook to an installation from before 09/05', async () => {
    const s = await setup(JSON.stringify({ hooks: { PermissionRequest: [ours()] } }));
    expect((await s.install()).stdout).toContain('Until then it does nothing');
    expect((await s.read()).hooks.PermissionRequest).toEqual(permission());
  });

  it('creates a missing settings file without a backup', async () => {
    const s = await setup();
    expect((await s.install()).code).toBe(0);
    expect(await s.read()).toEqual({
      hooks: {
        ...Object.fromEntries(EVENTS.map((e) => [e, [ours()]])),
        PreToolUse: asks(),
        PermissionRequest: permission(),
      },
    });
    expect(await s.backups()).toEqual([]);
  });

  it('quotes a command path with spaces, and still finds it on a rerun', async () => {
    const s = await setup('{}');
    await s.install('/my repo/scripts/hooks/claude-hook.sh');
    expect((await s.install('/my repo/scripts/hooks/claude-hook.sh')).stdout).toContain(
      'already set',
    );
    expect((await s.read()).hooks.Stop).toEqual([ours('"/my repo/scripts/hooks/claude-hook.sh"')]);
  });

  it('refuses a file that is not a JSON object and leaves it alone', async () => {
    const s = await setup('{ not json');
    const r = await s.install();
    expect(r.code).toBe(1);
    expect(await readFile(s.file, 'utf8')).toBe('{ not json');
    expect(await s.backups()).toEqual([]);
  });
});
