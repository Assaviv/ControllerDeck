import { WindowInfo } from '@controllerdeck/protocol';
import { ConnectorError } from '../../../connectors/define.js';
import type { Part, Windows } from '../../platform.js';
import { desktopIdFor } from '../app-name.js';
import type { DesktopEntryIndex } from '../desktop-entries.js';
import type { LinuxDeps } from '../index.js';
import { Unavailable, type KWinClient } from './kwin.js';
import type { Command, RawWindow } from './scripts.js';

type Index = Pick<DesktopEntryIndex, 'get' | 'has' | 'list'>;

/**
 * A window as KWin reports it, with the app's desktop id, so that a rule or a button made from
 * the app list means the same app. Undefined when it isn't a window.
 */
export function toWindowInfo(raw: unknown, index: Index): WindowInfo | undefined {
  const { id, desktopFile, wmClass, title, workspace } = (raw ?? {}) as Partial<RawWindow>;
  const w = WindowInfo.safeParse({
    id,
    wmClass: wmClass || null,
    appId: desktopFile || null,
    title,
    workspace,
  });
  if (!w.success) return undefined;
  return { ...w.data, appId: desktopIdFor(w.data, index) ?? w.data.appId };
}

/** `Firefox` and `firefox.desktop` are the same app. */
const appKey = (id: string) => id.toLowerCase().replace(/\.desktop$/, '');

export interface KdeWindowsDeps {
  kwin: Pick<KWinClient, 'available' | 'reason' | 'run'>;
  index: () => Index;
  /** Starts an installed app. */
  launch: (id: string) => Promise<void>;
  log: LinuxDeps['log'];
}

/** The `windows` part: there while our script in KWin reports. */
export function createKdeWindows({
  kwin,
  index,
  launch,
  log,
}: KdeWindowsDeps): () => Part<Windows> {
  const run = async (command: Command): Promise<unknown> => {
    if (kwin.reason) throw new ConnectorError(kwin.reason);
    try {
      return await kwin.run(command);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'KWin command failed');
      const gone = err instanceof Unavailable ? err.message : kwin.reason;
      throw new ConnectorError(gone ?? 'KWin could not do that');
    }
  };
  const done = async (command: Command) => (await run(command)) === true;

  const list = async () => {
    const answer = (await run({ do: 'list' })) as { windows?: unknown; active?: unknown } | null;
    const apps = index();
    const windows = Array.isArray(answer?.windows) ? answer.windows : [];
    return {
      windows: windows.flatMap((w) => toWindowInfo(w, apps) ?? []),
      active: toWindowInfo(answer?.active, apps) ?? null,
    };
  };

  /** To the app's window that `pick` chooses, or starts the app when it has none. */
  const toApp = async (
    appId: string,
    pick: (windows: WindowInfo[], active: WindowInfo | null) => WindowInfo,
  ) => {
    const { windows, active } = await list();
    const own = windows.filter((w) => appKey(w.appId ?? w.wmClass ?? '') === appKey(appId));
    if (own.length > 0) return done({ do: 'focus', id: pick(own, active).id });
    const id = appId.endsWith('.desktop') ? appId : `${appId}.desktop`;
    if (!index().has(id)) return false;
    await launch(id);
    return true;
  };

  const api: Windows = {
    activeWindow: async () => (await list()).active,
    listWindows: async () => (await list()).windows,
    focusWindow: (id) => done({ do: 'focus', id }),
    focusApp: (appId) => toApp(appId, (own) => own[0]!),
    // By id, which never changes, so that pressing again visits every window.
    cycleApp: (appId) =>
      toApp(appId, (own, active) => {
        const sorted = [...own].sort((a, b) => (a.id < b.id ? -1 : 1));
        const at = sorted.findIndex((w) => w.id === active?.id);
        return at < 0 ? own[0]! : sorted[(at + 1) % sorted.length]!;
      }),
    moveToWorkspace: (id, ws) => done({ do: 'move', id, ws }),
    switchWorkspace: (ws) => done({ do: 'switch', ws }),
    windowAction: (id, action) => done({ do: 'action', id, action }),
  };
  return () => (kwin.reason ? { ok: false, reason: kwin.reason } : { ok: true, api });
}
