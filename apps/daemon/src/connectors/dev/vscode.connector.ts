import { basename } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { WindowInfo } from '@controllerdeck/protocol';
import { need } from '../../platform/platform.js';
import { ConnectorError, defineConnector, type ConnectorContext } from '../define.js';
import { homeFolder } from '../files/home-folder.js';

const FOCUS_TRIES = 10;
const FOCUS_EVERY_MS = 400;

const isCode = (w: WindowInfo) => /(^|\.)(vs)?code(\.desktop)?$/i.test(w.appId ?? w.wmClass ?? '');

/**
 * Brings the folder's window to the front. Wayland doesn't let VS Code do that itself when it
 * was started from here. Its title is "file - folder - Visual Studio Code"; with a title set by
 * the user, only a window that is new can be told apart. Best effort: the folder is open anyway.
 */
async function focusFolder(ctx: ConnectorContext, folder: string, before: Set<string>) {
  const name = basename(folder);
  try {
    for (let i = 0; i < FOCUS_TRIES; i++) {
      await sleep(FOCUS_EVERY_MS);
      // Read again each time: the part can come and go.
      const part = ctx.platform.windows;
      if (!part.ok) return;
      const windows = (await part.api.listWindows()).filter(isCode);
      const win =
        windows.find((w) => w.title.split(' - ').includes(name)) ??
        windows.find((w) => !before.has(w.id));
      if (win) return void (await part.api.focusWindow(win.id));
    }
  } catch (err) {
    ctx.log.info({ err }, 'could not focus the VS Code window');
  }
}

export const devOpenInVSCode = defineConnector({
  id: 'dev.open-in-vscode',
  title: 'Open in VS Code',
  category: 'Dev',
  icon: 'code',
  needs: ['launcher'],
  description: 'Open a folder in Visual Studio Code.',
  params: z.strictObject({ folder: homeFolder('Folder') }),
  run: async ({ folder }, ctx) => {
    const code = ctx.platform.paths.findProgram('code');
    if (!code) throw new ConnectorError('VS Code (code) is not installed');
    const windows = ctx.platform.windows;
    const before = new Set(
      windows.ok ? (await windows.api.listWindows().catch(() => [])).map((w) => w.id) : [],
    );
    // `--` so the folder can never be read as an option (it is absolute anyway).
    await need(ctx.platform.launcher).start(code, ['--', folder]);
    await focusFolder(ctx, folder, before);
  },
});
