import { join } from 'node:path';
import { ask, openStream, ownSockets, pathsIn, workspaceIndex } from '../compositor.js';
import type { Compositor, RawWindow } from '../compositor.js';

// Hyprland's two sockets (https://wiki.hypr.land/IPC/), in a folder per session: one answers a
// request and closes, the other one sends a line per event. Written from the source of 0.54 to 0.57,
// and tested only with fake sockets: Hyprland doesn't start without a GPU. The parser of 0.57.2 took
// the Lua commands.

const REQUESTS = '.socket.sock';
const EVENTS = '.socket2.sock';
/** Hyprland cuts the text of an event at 1024 bytes. */
const MAX_LINE = 64 * 1024;

/** `activewindow` is also sent when the title of the focused window changes. */
const CONCERN_FOCUS = new Set([
  ...['activewindow', 'activewindowv2', 'closewindow', 'movewindow', 'workspace', 'focusedmon'],
  'activespecial',
]);

const request = (dir: string, text: string): Promise<string> =>
  ask(join(dir, REQUESTS), text, (data, ended) => (ended ? data.toString('utf8') : undefined));

const query = async (dir: string, what: string): Promise<unknown> =>
  JSON.parse(await request(dir, `j/${what}`));

interface Client {
  address?: unknown;
  mapped?: unknown;
  class?: unknown;
  title?: unknown;
  /** Named and special workspaces have a negative id, or none since 0.57. */
  workspace?: { id?: unknown } | null;
  focusHistoryID?: unknown;
}

const ADDRESS = /^0x[0-9a-f]{1,16}$/;

/** Hyprland's address as the decimal number that window ids are everywhere else, and back. */
const toId = (address: string) => BigInt(address).toString();
const toAddress = (id: string) => `0x${BigInt(id).toString(16)}`;

export function toRawWindow(client: unknown): RawWindow | undefined {
  const c = (client ?? {}) as Client;
  if (typeof c.address !== 'string' || !ADDRESS.test(c.address) || c.mapped === false) {
    return undefined;
  }
  return {
    id: toId(c.address),
    app: c.class,
    title: c.title,
    workspace: workspaceIndex(c.workspace?.id),
  };
}

/** Its place in the list of recently used windows. */
const recent = (client: unknown) => {
  const n = (client as Client | null)?.focusHistoryID;
  return typeof n === 'number' && n >= 0 ? n : Infinity;
};

const list = async (dir: string): Promise<RawWindow[]> => {
  const clients = await query(dir, 'clients');
  if (!Array.isArray(clients)) throw new Error('not a list of windows');
  return [...(clients as unknown[])]
    .sort((a, b) => (recent(a) === recent(b) ? 0 : recent(a) - recent(b)))
    .flatMap((c) => toRawWindow(c) ?? []);
};

/** A command in both languages. Only fixed words, checked numbers and hexadecimal addresses. */
interface Command {
  /** Before 0.55, and up to 0.56 with an old config file. */
  plain: string[];
  /** With a Lua config, the only one since 0.57. */
  lua: string;
}

/** Asked every time: the config decides, and it can change while Hyprland runs. */
async function usesLua(dir: string): Promise<boolean> {
  // An older version answers "unknown request".
  const answer = await request(dir, 'j/status');
  return /"configProvider":\s*"lua"/.test(answer);
}

async function run(dir: string, { plain, lua }: Command): Promise<boolean> {
  const text = (await usesLua(dir))
    ? `dispatch hl.dsp.${lua}`
    : plain.length === 1
      ? `dispatch ${plain[0]}`
      : `[[BATCH]]${plain.map((c) => `dispatch ${c}`).join(';')}`;
  const answer = (await request(dir, text)).trim();
  // One "ok" per command, or the text of an error.
  if (/^(ok\s*)+$/.test(answer)) return true;
  throw new Error(`Hyprland: ${answer.slice(0, 200)}`);
}

/** Runs a command on a window, if it is still there. */
async function onWindow(dir: string, id: string, command: (address: string) => Command) {
  if (!(await list(dir)).some((w) => w.id === id)) return false;
  return run(dir, command(`address:${toAddress(id)}`));
}

export function createHyprlandIpc(env: NodeJS.ProcessEnv = process.env): Compositor {
  const root = join(env.XDG_RUNTIME_DIR ?? '', 'hypr');
  return {
    name: 'Hyprland',
    // The folder of a session, by its event socket.
    sockets: async () => {
      if (!env.XDG_RUNTIME_DIR) return [];
      const all = await ownSockets((await pathsIn(root)).map((dir) => join(dir, EVENTS)));
      const dirs = all.map((s) => s.slice(0, -EVENTS.length - 1));
      const named = dirs.filter((d) => d === join(root, env.HYPRLAND_INSTANCE_SIGNATURE ?? ''));
      return [...new Set([...named, ...dirs])];
    },
    follow: async (dir, onChange, onEnd) => {
      let rest = '';
      const stream = await openStream(
        join(dir, EVENTS),
        (chunk) => {
          // Only the names of the events are read, so a character cut in two doesn't matter.
          const lines = (rest + chunk.toString('latin1')).split('\n');
          rest = lines.pop() ?? '';
          if (rest.length > MAX_LINE) throw new Error('line too long');
          if (lines.some((l) => CONCERN_FOCUS.has(l.split('>>', 1)[0]!))) onChange();
        },
        onEnd,
      );
      return () => stream.close();
    },
    list,
    active: async (dir) => toRawWindow(await query(dir, 'activewindow')) ?? null,
    focus: (dir, id) =>
      onWindow(dir, id, (w) => ({
        plain: [`focuswindow ${w}`],
        lua: `focus({ window = "${w}" })`,
      })),
    close: (dir, id) =>
      onWindow(dir, id, (w) => ({
        plain: [`closewindow ${w}`],
        lua: `window.close({ window = "${w}" })`,
      })),
    toggleFullscreen: (dir, id) =>
      onWindow(dir, id, (w) => ({
        // The old command only knows the focused window.
        plain: [`focuswindow ${w}`, 'fullscreen 0'],
        lua: `window.fullscreen({ mode = "fullscreen", action = "toggle", window = "${w}" })`,
      })),
    move: (dir, id, n) =>
      onWindow(dir, id, (w) => ({
        plain: [`movetoworkspacesilent ${n},${w}`],
        lua: `window.move({ workspace = "${n}", follow = false, window = "${w}" })`,
      })),
    show: async (dir, n) => {
      // Going where you are is an error, or leads to the previous one (`workspace_back_and_forth`).
      const now = (await query(dir, 'activeworkspace')) as { id?: unknown } | null;
      if (now?.id === n) return true;
      return run(dir, { plain: [`workspace ${n}`], lua: `focus({ workspace = "${n}" })` });
    },
    locked: async (dir) =>
      ((await query(dir, 'locked')) as { locked?: unknown } | null)?.locked === true,
  };
}
