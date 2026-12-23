import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeRuntimeDir } from '../../../test/fake-socket.js';
import { testPlatform } from '../../../test/platform.js';
import { need, type Platform } from '../../platform.js';

// A fake of its two sockets, made from the source of 0.54 to 0.57.

const EVIL = '" }) hl.dsp.exec("touch /tmp/pwned") --;kill';
const ADDRESS = '0x55d0c0ffee';
const ID = String(BigInt(ADDRESS));

const CLIENTS = [
  { address: '0x10', mapped: true, class: 'foot', title: 'two', workspace: { id: 2, name: '2' } },
  { address: ADDRESS, class: EVIL, title: EVIL, workspace: { id: 1 }, unknown: [{}] },
  { address: '0x20', class: 'kitty', title: 'special', workspace: { id: -99, name: 'special' } },
  { address: '0x21', class: 'kitty', title: 'named', workspace: { name: 'web' } }, // since 0.57
  { address: '0x30', mapped: false, class: 'hidden', title: '', workspace: { id: 1 } },
  { address: 'kill', class: 'x', title: 'x' },
].map((c, i) => ({ ...c, focusHistoryID: [1, 0, 2, 3, 4, 5][i] }));

let run: Awaited<ReturnType<typeof fakeRuntimeDir>>;
let platform: Platform;
let seen: [boolean, string | null][];

beforeEach(async () => {
  run = await fakeRuntimeDir();
  vi.stubEnv('XDG_RUNTIME_DIR', run.dir);
  vi.stubEnv('HYPRLAND_INSTANCE_SIGNATURE', undefined);
  seen = [];
  platform = testPlatform({ desktop: 'hyprland' });
  platform.events.on('window', (ok, w) => seen.push([ok, w?.title ?? null]));
});
afterEach(async () => {
  await platform.close();
  vi.unstubAllEnvs();
  await run.remove();
});

async function fakeHyprland(signature: string, lua: boolean) {
  const dir = join(run.dir, 'hypr', signature);
  await mkdir(dir, { recursive: true });
  const requests: string[] = [];
  const state = { active: CLIENTS[1] as object, workspace: 1, reply: 'ok' };
  const answers: Record<string, () => unknown> = {
    'j/clients': () => CLIENTS,
    'j/activewindow': () => state.active,
    'j/activeworkspace': () => ({ id: state.workspace }),
    'j/locked': () => ({ locked: false }),
  };
  const commands = await run.listen(join(dir, '.socket.sock'), (s) => {
    s.on('data', (d) => {
      const text = d.toString();
      if (text === 'j/status') {
        return void s.end(lua ? '{\n    "configProvider": "lua"\n}' : 'unknown request');
      }
      const answer = answers[text];
      if (!answer) requests.push(text);
      const out = Buffer.from(answer ? JSON.stringify(answer()) : state.reply);
      s.write(out.subarray(0, 9)); // In two pieces.
      setTimeout(() => s.end(out.subarray(9)), 2);
    });
  });
  const events = await run.listen(join(dir, '.socket2.sock'), () => {});
  return {
    requests,
    state,
    send: (text: string) => events.clients.forEach((s) => s.write(text)),
    close: async () => {
      await events.close();
      await commands.close();
    },
  };
}

describe('windows on Hyprland', () => {
  it('lists them, the last used first; only numbered workspaces have a number', async () => {
    await fakeHyprland('a_1_1', true);
    await platform.start();
    const list = await need(platform.windows).listWindows();
    expect(list.map((w) => [w.id, w.title, w.workspace])).toEqual([
      [ID, EVIL, 0],
      ['16', 'two', 1],
      ['32', 'special', -1],
      ['33', 'named', -1],
    ]);
    expect(seen).toEqual([[true, EVIL]]);
  });

  const all = async () => {
    const w = need(platform.windows);
    expect(await w.focusWindow(ID)).toBe(true);
    expect(await w.windowAction(ID, 'close')).toBe(true);
    expect(await w.windowAction(ID, 'fullscreen')).toBe(true);
    expect(await w.moveToWorkspace(ID, 3)).toBe(true);
    expect(await w.switchWorkspace(3)).toBe(true);
    expect(await w.focusApp(EVIL)).toBe(true);
  };

  it('speaks Lua to a version with a Lua config', async () => {
    const { requests } = await fakeHyprland('a_1_1', true);
    await platform.start();
    await all();
    // These exact texts were given to the parser of Hyprland 0.57.2.
    expect(requests).toEqual([
      `dispatch hl.dsp.focus({ window = "address:${ADDRESS}" })`,
      `dispatch hl.dsp.window.close({ window = "address:${ADDRESS}" })`,
      `dispatch hl.dsp.window.fullscreen({ mode = "fullscreen", action = "toggle", window = "address:${ADDRESS}" })`,
      `dispatch hl.dsp.window.move({ workspace = "4", follow = false, window = "address:${ADDRESS}" })`,
      'dispatch hl.dsp.focus({ workspace = "4" })',
      `dispatch hl.dsp.focus({ window = "address:${ADDRESS}" })`,
    ]);
  });

  it('and plain commands to an older one', async () => {
    const hyprland = await fakeHyprland('a_1_1', false);
    await platform.start();
    hyprland.state.reply = 'ok';
    const w = need(platform.windows);
    await w.focusWindow(ID);
    await w.windowAction(ID, 'close');
    await w.moveToWorkspace(ID, 3);
    await w.switchWorkspace(3);
    hyprland.state.reply = 'ok\n\n\nok\n\n\n';
    expect(await w.windowAction(ID, 'fullscreen')).toBe(true);
    expect(hyprland.requests).toEqual([
      `dispatch focuswindow address:${ADDRESS}`,
      `dispatch closewindow address:${ADDRESS}`,
      `dispatch movetoworkspacesilent 4,address:${ADDRESS}`,
      'dispatch workspace 4',
      `[[BATCH]]dispatch focuswindow address:${ADDRESS};dispatch fullscreen 0`,
    ]);
  });

  it('sends nothing for a window that is gone, a bad id, or the workspace it is on', async () => {
    const { requests } = await fakeHyprland('a_1_1', true);
    await platform.start();
    const w = need(platform.windows);
    expect(await w.focusWindow('999')).toBe(false);
    expect(await w.focusWindow(ADDRESS)).toBe(false);
    expect(await w.windowAction(`${ID}" })`, 'close')).toBe(false);
    expect(await w.switchWorkspace(0)).toBe(true);
    await expect(w.windowAction(ID, 'minimize')).rejects.toThrow('Not available on Hyprland');
    expect(requests).toEqual([]);
  });

  it('an error from Hyprland is a failed action', async () => {
    const hyprland = await fakeHyprland('a_1_1', true);
    await platform.start();
    hyprland.state.reply = 'Invalid dispatcher';
    await expect(need(platform.windows).focusWindow(ID)).rejects.toThrow(
      'Hyprland could not do that',
    );
  });
});

describe('following Hyprland', () => {
  it('reads events in pieces, and passes over those it does not know', async () => {
    const hyprland = await fakeHyprland('a_1_1', true);
    await platform.start();
    hyprland.state.active = CLIENTS[0]!;
    hyprland.send('newthing>>1,2\nopenlayer>>x\nactivewin');
    await new Promise((r) => setTimeout(r, 200));
    expect(seen).toHaveLength(1);
    hyprland.send('dow>>foot,two\n');
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([true, 'two']));
    hyprland.state.active = {};
    hyprland.send('workspace>>5\nactivewindow>>,\n');
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([true, null]));
  });

  it('a line without an end closes the connection', async () => {
    const hyprland = await fakeHyprland('a_1_1', true);
    await platform.start();
    hyprland.send('x'.repeat(70_000));
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([false, null]));
  });

  it('finds the next session under its new name, past the folder of the old one', async () => {
    const old = await fakeHyprland('a_1_1', true);
    vi.stubEnv('HYPRLAND_INSTANCE_SIGNATURE', 'a_1_1');
    await platform.start();
    await old.close();
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([false, null]));
    expect(platform.windows).toEqual({ ok: false, reason: 'Hyprland is not running' });
    const next = await fakeHyprland('b_2_2', true);
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([true, EVIL]), 5000);
    await need(platform.windows).switchWorkspace(4);
    expect(next.requests).toHaveLength(1);
  });
});
