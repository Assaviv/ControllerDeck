import {
  ask,
  MAX_MESSAGE,
  openStream,
  ownSockets,
  pathsIn,
  workspaceIndex,
} from '../compositor.js';
import type { Compositor, RawWindow } from '../compositor.js';

// Sway's socket (sway-ipc(7)): the i3 protocol. A message is "i3-ipc", the length and the type of
// the payload (32 bits each, in the byte order of the PC), and the payload, which is JSON.

const MAGIC = Buffer.from('i3-ipc');
const HEADER = MAGIC.length + 8;
const RUN_COMMAND = 0;
const SUBSCRIBE = 2;
const GET_TREE = 4;
/** The type of a message that nobody asked for has the highest bit. */
const EVENT_WINDOW = 0x80000003;

export interface SwayMessage {
  type: number;
  payload: Buffer;
}

export function encode(type: number, payload = ''): Buffer {
  const header = Buffer.alloc(HEADER);
  MAGIC.copy(header);
  header.writeUInt32LE(Buffer.byteLength(payload), MAGIC.length);
  header.writeUInt32LE(type, MAGIC.length + 4);
  return Buffer.concat([header, Buffer.from(payload)]);
}

/** The first message in `data` and what comes after it; undefined while it isn't complete. */
export function decode(data: Buffer): { message: SwayMessage; rest: Buffer } | undefined {
  if (data.length < HEADER) return undefined;
  const length = data.readUInt32LE(MAGIC.length);
  if (!data.subarray(0, MAGIC.length).equals(MAGIC) || length > MAX_MESSAGE) {
    throw new Error('not a message from Sway');
  }
  const end = HEADER + length;
  if (data.length < end) return undefined;
  const type = data.readUInt32LE(MAGIC.length + 4);
  return { message: { type, payload: data.subarray(HEADER, end) }, rest: data.subarray(end) };
}

const json = (m: SwayMessage): unknown => JSON.parse(m.payload.toString('utf8'));

const request = (socket: string, type: number, payload?: string): Promise<unknown> =>
  ask(socket, encode(type, payload), (data) => {
    const first = decode(data);
    return first && json(first.message);
  });

/** Runs one command. It may hold only fixed words and checked numbers: Sway parses the text. */
async function run(socket: string, command: string): Promise<boolean> {
  const results = await request(socket, RUN_COMMAND, command);
  return (
    Array.isArray(results) &&
    results.length > 0 &&
    results.every((r: { success?: unknown } | null) => r?.success === true)
  );
}

interface Node {
  id?: unknown;
  type?: unknown;
  name?: unknown;
  num?: unknown;
  pid?: unknown;
  app_id?: unknown;
  window_properties?: { class?: unknown } | null;
  focused?: unknown;
  /** Ids of the children, the most recently used first. */
  focus?: unknown;
  nodes?: unknown;
  floating_nodes?: unknown;
}

const nodes = (v: unknown): Node[] =>
  Array.isArray(v) ? v.filter((n) => typeof n === 'object' && n !== null) : [];

/** The windows in a tree, the most recently used first. A window is a node with a process. */
export function windowsIn(tree: unknown): (RawWindow & { focused: boolean })[] {
  const out: (RawWindow & { focused: boolean })[] = [];
  const visit = (n: Node, workspace: number) => {
    if (n.type === 'workspace') workspace = workspaceIndex(n.num);
    if (typeof n.pid === 'number' && Number.isInteger(n.id)) {
      out.push({
        id: String(n.id),
        app: n.app_id || n.window_properties?.class,
        title: n.name,
        workspace,
        focused: n.focused === true,
      });
      return;
    }
    const order = Array.isArray(n.focus) ? n.focus : [];
    const place = (c: Node) => {
      const at = order.indexOf(c.id);
      return at < 0 ? order.length : at;
    };
    [...nodes(n.nodes), ...nodes(n.floating_nodes)]
      .sort((a, b) => place(a) - place(b))
      .forEach((c) => visit(c, workspace));
  };
  visit(nodes([tree])[0] ?? {}, -1);
  return out;
}

const list = async (socket: string) => windowsIn(await request(socket, GET_TREE));

export function createSwayIpc(env: NodeJS.ProcessEnv = process.env): Compositor {
  return {
    name: 'Sway',
    sockets: async () => {
      const mine = `/sway-ipc.${process.getuid?.()}.`;
      const inDir = (await pathsIn(env.XDG_RUNTIME_DIR ?? '')).filter(
        (p) => p.includes(mine) && p.endsWith('.sock'),
      );
      const named = env.SWAYSOCK ? await ownSockets([env.SWAYSOCK]) : [];
      return [...new Set([...named, ...(await ownSockets(inDir))])];
    },
    follow: async (socket, onChange, onEnd) => {
      let rest: Buffer = Buffer.alloc(0);
      const stream = await openStream(
        socket,
        (chunk) => {
          rest = Buffer.concat([rest, chunk]);
          for (let m = decode(rest); m; m = decode(rest)) {
            rest = m.rest;
            if (concernsFocus(m.message)) onChange();
          }
        },
        onEnd,
      );
      stream.write(encode(SUBSCRIBE, '["window","workspace"]'));
      return () => stream.close();
    },
    list,
    active: async (socket) => (await list(socket)).find((w) => w.focused) ?? null,
    focus: (socket, id) => run(socket, `[con_id=${id}] focus`),
    close: (socket, id) => run(socket, `[con_id=${id}] kill`),
    toggleFullscreen: (socket, id) => run(socket, `[con_id=${id}] fullscreen toggle`),
    // With `workspace_auto_back_and_forth`, going where you are would lead to the previous one.
    move: (socket, id, n) =>
      run(
        socket,
        `[con_id=${id}] move --no-auto-back-and-forth container to workspace number ${n}`,
      ),
    show: (socket, n) => run(socket, `workspace --no-auto-back-and-forth number ${n}`),
  };
}

/**
 * Everything but a new title in the background, which some programs change all the time. Also the
 * answer to `SUBSCRIBE`: from then on nothing is missed, so this is the time to look.
 */
function concernsFocus(m: SwayMessage): boolean {
  if (m.type !== EVENT_WINDOW) return true;
  const { change, container } = json(m) as { change?: unknown; container?: Node | null };
  return change !== 'title' || container?.focused === true;
}
