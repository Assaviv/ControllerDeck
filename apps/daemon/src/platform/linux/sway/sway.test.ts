import { chmod, writeFile } from 'node:fs/promises';
import type { Socket } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeRuntimeDir } from '../../../test/fake-socket.js';
import { testPlatform } from '../../../test/platform.js';
import { need, type Platform } from '../../platform.js';
import { MAX_MESSAGE } from '../compositor.js';
import { decode, encode, windowsIn } from './sway.js';

const EVIL = 'x"] kill; [title=".*"] kill; exec touch /tmp/pwned';

interface Win {
  id: number;
  app: string;
  title: string;
  ws: number | null;
  focused?: boolean;
}

/** What Sway 1.12 answers, with less in it, and with a field that nobody knows. */
const tree = (windows: Win[]) => {
  const groups = Map.groupBy(windows, (w) => w.ws);
  return {
    id: 1,
    type: 'root',
    focus: [2],
    nodes: [
      {
        id: 2,
        type: 'output',
        focus: [],
        nodes: [...groups].map(([ws, list], i) => ({
          id: 100 + i,
          type: 'workspace',
          name: ws === null ? 'web' : String(ws),
          num: ws ?? -1,
          focus: list.map((w) => w.id),
          // The order on the screen is another one than that of use.
          nodes: [...list].reverse().map((w) => ({
            id: w.id,
            type: 'con',
            pid: 1,
            app_id: w.app,
            name: w.title,
            focused: !!w.focused,
            new_in_a_later_version: { deep: [1] },
          })),
          floating_nodes: [],
        })),
      },
    ],
  };
};

let run: Awaited<ReturnType<typeof fakeRuntimeDir>>;
let platform: Platform;
let seen: [boolean, string | null][];

beforeEach(async () => {
  run = await fakeRuntimeDir();
  vi.stubEnv('XDG_RUNTIME_DIR', run.dir);
  vi.stubEnv('SWAYSOCK', undefined);
  seen = [];
  platform = testPlatform({ desktop: 'sway' });
  platform.events.on('window', (ok, w) => seen.push([ok, w?.title ?? null]));
});
afterEach(async () => {
  await platform.close();
  vi.unstubAllEnvs();
  await run.remove();
});

const socketPath = (pid: number) => join(run.dir, `sway-ipc.${process.getuid!()}.${pid}.sock`);

/** A Sway that records commands. `chunk` splits all it sends. */
async function fakeSway(path: string, windows: Win[], chunk = Infinity) {
  const commands: string[] = [];
  const followers = new Set<Socket>();
  const write = (s: Socket, data: Buffer) => {
    for (let i = 0; i < data.length; i += chunk) s.write(data.subarray(i, i + chunk));
  };
  const state = { windows, trees: 0, reply: '[{"success":true}]' };
  const server = await run.listen(path, (s) => {
    let rest = Buffer.alloc(0);
    s.on('data', (d) => {
      rest = Buffer.concat([rest, d]);
      for (let m = decode(rest); m; m = decode(rest)) {
        rest = Buffer.from(m.rest);
        const { type, payload } = m.message;
        if (type === 2) followers.add(s);
        if (type === 0) commands.push(payload.toString());
        if (type === 4) state.trees++;
        const answer =
          type === 4 ? JSON.stringify(tree(state.windows)) : type === 0 ? state.reply : '{}';
        write(s, encode(type, answer));
      }
    });
  });
  const event = (change: string, container: object = {}) =>
    encode(0x80000003, JSON.stringify({ change, container }));
  return {
    ...server,
    commands,
    state,
    event,
    send: (data: Buffer) => followers.forEach((s) => write(s, data)),
  };
}

const WINDOWS: Win[] = [
  { id: 7, app: 'foot', title: 'one', ws: 1, focused: true },
  { id: 9, app: EVIL, title: EVIL, ws: 1 },
  { id: 12, app: 'foot', title: 'three', ws: null },
];

describe('Sway messages', () => {
  it('are read one by one, also when they are split or joined', () => {
    const two = Buffer.concat([encode(4, '{"a":1}'), encode(0x80000003, '{}')]);
    for (let i = 0; i < 14 + 7; i++) expect(decode(two.subarray(0, i))).toBeUndefined();
    const first = decode(two)!;
    expect(first.message.payload.toString()).toBe('{"a":1}');
    expect(decode(first.rest)!.message.type).toBe(0x80000003);
  });

  it('of another kind, or too long, are refused', () => {
    expect(() => decode(Buffer.from('HTTP/1.1 200 OK'))).toThrow('not a message');
    const long = encode(4, '{}');
    long.writeUInt32LE(MAX_MESSAGE + 1, 6);
    expect(() => decode(long)).toThrow('not a message');
  });

  it('a tree of any shape gives the windows it has', () => {
    expect(windowsIn(null)).toEqual([]);
    expect(windowsIn({ nodes: 'x', floating_nodes: [null, 3, { pid: 'x', id: 4 }] })).toEqual([]);
    const x11 = { id: 5, pid: 2, app_id: null, window_properties: { class: 'Gimp' }, name: null };
    expect(windowsIn({ floating_nodes: [x11] })).toEqual([
      { id: '5', app: 'Gimp', title: null, workspace: -1, focused: false },
    ]);
  });
});

describe('windows on Sway', () => {
  it('lists them, the last used first, with 0-based workspaces', async () => {
    await fakeSway(socketPath(1), WINDOWS, 5); // Every answer comes in pieces.
    await platform.start();
    const list = await need(platform.windows).listWindows();
    expect(list.map((w) => [w.id, w.title, w.workspace])).toEqual([
      ['7', 'one', 0],
      ['9', EVIL, 0],
      ['12', 'three', -1],
    ]);
    expect(seen).toEqual([[true, 'one']]);
  });

  it('sends commands with only numbers and fixed words in them', async () => {
    const sway = await fakeSway(socketPath(1), WINDOWS);
    await platform.start();
    const w = need(platform.windows);
    expect(await w.focusWindow('9')).toBe(true);
    await w.windowAction('9', 'close');
    await w.windowAction('9', 'fullscreen');
    await w.moveToWorkspace('9', 3);
    await w.switchWorkspace(0);
    await w.focusApp(EVIL);
    expect(sway.commands).toEqual([
      '[con_id=9] focus',
      '[con_id=9] kill',
      '[con_id=9] fullscreen toggle',
      '[con_id=9] move --no-auto-back-and-forth container to workspace number 4',
      'workspace --no-auto-back-and-forth number 1',
      '[con_id=9] focus',
    ]);
  });

  it('sends nothing for an id or a workspace that is not a plain number', async () => {
    const sway = await fakeSway(socketPath(1), WINDOWS);
    await platform.start();
    const w = need(platform.windows);
    for (const id of ['', '9] kill', '-1', '0x9', '9\n', '9'.repeat(30)]) {
      expect(await w.focusWindow(id)).toBe(false);
      expect(await w.windowAction(id, 'close')).toBe(false);
      expect(await w.moveToWorkspace(id, 1)).toBe(false);
    }
    for (const ws of [-1, 1.5, NaN, 100, '1; kill' as unknown as number]) {
      expect(await w.switchWorkspace(ws)).toBe(false);
      expect(await w.moveToWorkspace('9', ws)).toBe(false);
    }
    expect(sway.commands).toEqual([]);
  });

  it('says what Sway cannot do, and that a window is gone', async () => {
    const sway = await fakeSway(socketPath(1), WINDOWS);
    await platform.start();
    const w = need(platform.windows);
    for (const action of ['minimize', 'maximize', 'unmaximize'] as const) {
      await expect(w.windowAction('9', action)).rejects.toThrow('Not available on Sway');
    }
    expect(sway.commands).toEqual([]);
    sway.state.reply = '[{"success":false,"error":"No matching node."}]';
    expect(await w.focusWindow('99')).toBe(false);
  });

  it('cycles through the windows of an app', async () => {
    const sway = await fakeSway(socketPath(1), WINDOWS);
    await platform.start();
    await need(platform.windows).cycleApp('foot.desktop');
    expect(sway.commands).toEqual(['[con_id=12] focus']);
  });
});

describe('following Sway', () => {
  it('reports a change once, and many changes together', async () => {
    const sway = await fakeSway(socketPath(1), WINDOWS, 7);
    await platform.start();
    sway.state.windows = [{ ...WINDOWS[0]!, title: 'new' }];
    const before = sway.state.trees;
    const at = Date.now();
    sway.send(Buffer.concat(Array.from({ length: 300 }, () => sway.event('focus'))));
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([true, 'new']));
    expect(Date.now() - at).toBeLessThan(500);
    await new Promise((r) => setTimeout(r, 250));
    expect(seen).toHaveLength(2);
    expect(sway.state.trees - before).toBeLessThanOrEqual(3);
  });

  it('does not look again for a title in the background', async () => {
    const sway = await fakeSway(socketPath(1), WINDOWS);
    await platform.start();
    await vi.waitFor(() => expect(sway.state.trees).toBe(2)); // At the start, and once subscribed.
    const before = sway.state.trees;
    sway.send(sway.event('title', { focused: false }));
    await new Promise((r) => setTimeout(r, 200));
    expect(sway.state.trees).toBe(before);
    sway.send(sway.event('title', { focused: true }));
    await vi.waitFor(() => expect(sway.state.trees).toBe(before + 1));
  });

  it('a lost connection makes it unavailable, and a new Sway is found', async () => {
    const old = await fakeSway(socketPath(1), WINDOWS);
    await platform.start();
    const kept = need(platform.windows);
    await old.close();
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([false, null]));
    expect(platform.windows).toEqual({ ok: false, reason: 'Sway is not running' });
    await expect(kept.listWindows()).rejects.toThrow('Sway is not running');
    const next = await fakeSway(socketPath(2), [{ ...WINDOWS[0]!, title: 'again' }]);
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([true, 'again']), 5000);
    await kept.switchWorkspace(1);
    expect(next.commands).toHaveLength(1);
  });

  it('nonsense from the socket ends the connection', async () => {
    const sway = await fakeSway(socketPath(1), WINDOWS);
    await platform.start();
    sway.send(Buffer.from('this is not a message from Sway'));
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([false, null]));
  });

  it('passes over files that are no running Sway of this user', async () => {
    await writeFile(join(run.dir, `sway-ipc.${process.getuid!()}.1.sock`), 'a file');
    await writeFile(join(run.dir, 'sway-ipc.99999.2.sock'), 'of another user');
    const foreign = await fakeSway(join(run.dir, 'other.sock'), WINDOWS);
    await fakeSway(socketPath(4), [{ ...WINDOWS[0]!, title: 'mine' }]);
    vi.stubEnv('SWAYSOCK', join(run.dir, 'gone.sock'));
    await platform.start();
    expect(seen).toEqual([[true, 'mine']]);
    expect(foreign.state.trees).toBe(0);
  });

  it('with two sessions, takes the one of $SWAYSOCK, else the newest', async () => {
    await fakeSway(socketPath(1), [{ ...WINDOWS[0]!, title: 'first' }]);
    await new Promise((r) => setTimeout(r, 20));
    await fakeSway(socketPath(2), [{ ...WINDOWS[0]!, title: 'second' }]);
    await platform.start();
    vi.stubEnv('SWAYSOCK', socketPath(1));
    const other = testPlatform({ desktop: 'sway' });
    await other.start();
    expect((await need(platform.windows).activeWindow())?.title).toBe('second');
    expect((await need(other.windows).activeWindow())?.title).toBe('first');
    await other.close();
  });

  it('is found without the name of the desktop too', async () => {
    const unknown = testPlatform({ desktop: undefined });
    expect(unknown.windows).toEqual({ ok: false, reason: 'GNOME extension not active' });
    await fakeSway(socketPath(1), WINDOWS);
    // As in a bare session: no GNOME on the bus that would answer.
    vi.stubEnv('DBUS_SESSION_BUS_ADDRESS', `unix:path=${join(run.dir, 'no-bus')}`);
    void unknown.start();
    await vi.waitFor(() => expect(unknown.windows.ok).toBe(true));
    expect((await need(unknown.windows).activeWindow())?.title).toBe('one');
    await unknown.close();
    expect(unknown.windows.ok).toBe(false);
  });

  it('gives up on a socket it may not open', async () => {
    await fakeSway(socketPath(1), WINDOWS);
    await chmod(socketPath(1), 0o000);
    await platform.start();
    expect(platform.windows.ok).toBe(false);
  });
});
