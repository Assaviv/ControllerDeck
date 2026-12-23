import { ConnectorError } from '../../../connectors/define.js';
import type { LinuxDeps } from '../index.js';
import type { Part, Windows } from '../../platform.js';
import type { ShellApi } from './shell.js';

export const SHELL_INACTIVE = 'GNOME extension not active';

/** GNOME's app ids and window classes. A layout can come from another PC, so check here. */
const APP_ID = /^[A-Za-z0-9._-]+$/;

/** The `windows` part: there while the GNOME extension is on the bus. */
export function createWindows(shell: ShellApi, log: LinuxDeps['log']): () => Part<Windows> {
  /**
   * A failed D-Bus call (the extension vanished between the check and the call, a timeout)
   * becomes the same short "not active" error.
   */
  const guard = async <T>(call: () => Promise<T>): Promise<T> => {
    if (!shell.available) throw new ConnectorError(SHELL_INACTIVE);
    try {
      return await call();
    } catch (err) {
      log.warn({ err }, 'shell call failed');
      throw new ConnectorError(SHELL_INACTIVE);
    }
  };
  const api: Windows = {
    activeWindow: () => guard(() => shell.activeWindow()),
    listWindows: () => guard(() => shell.listWindows()),
    focusWindow: (id) => guard(() => shell.focusWindow(id)),
    focusApp: (id) => guard(async () => APP_ID.test(id) && (await shell.focusApp(id))),
    cycleApp: (id) => guard(async () => APP_ID.test(id) && (await shell.cycleApp(id))),
    moveToWorkspace: (id, ws) => guard(() => shell.moveToWorkspace(id, ws)),
    switchWorkspace: (ws) => guard(() => shell.switchWorkspace(ws)),
    windowAction: (id, action) => guard(() => shell.windowAction(id, action)),
  };
  return () => (shell.available ? { ok: true, api } : { ok: false, reason: SHELL_INACTIVE });
}
