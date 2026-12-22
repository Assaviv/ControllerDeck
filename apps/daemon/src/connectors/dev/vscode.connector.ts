import { basename } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { WindowInfo } from '@controllerdeck/protocol';
import { ConnectorError, defineConnector, type ConnectorContext } from '../define.js';
import { homeFolder } from '../files/home-folder.js';
import { launchDetached } from '../util/detached.js';
import { findOnPath } from '../util/which.js';

/** Resolved once at startup. */
export const codeBin: string | undefined = findOnPath('code');

const FOCUS_TRIES = 10;
const FOCUS_EVERY_MS = 400;

const isCode = (w: WindowInfo) => /(^|\.)(vs)?code(\.desktop)?$/i.test(w.appId ?? w.wmClass ?? '');

/**
 * Brings the folder's window to the front. Wayland doesn't let VS Code do that itself when it
 * was started from here. Its title is "file - folder - Visual Studio Code"; with a title set by
 * the user, only a window that is new can be told apart. Best effort: the folder is open anyway.
 */
async function focusFolder(ctx: ConnectorContext, folder: string, before: Set<string>) {
  const { shell } = ctx;
  if (!shell?.available) return;
  const name = basename(folder);
  try {
    for (let i = 0; i < FOCUS_TRIES; i++) {
      await sleep(FOCUS_EVERY_MS);
      const windows = (await shell.listWindows()).filter(isCode);
      const win =
        windows.find((w) => w.title.split(' - ').includes(name)) ??
        windows.find((w) => !before.has(w.id));
      if (win) return void (await shell.focusWindow(win.id));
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
  description: 'Open a folder in Visual Studio Code.',
  params: z.strictObject({ folder: homeFolder('Folder') }),
  run: async ({ folder }, ctx) => {
    if (!codeBin) throw new ConnectorError('VS Code (code) is not installed');
    const before = new Set(
      ctx.shell?.available ? (await ctx.shell.listWindows().catch(() => [])).map((w) => w.id) : [],
    );
    // `--` so the folder can never be read as an option (it is absolute anyway).
    await launchDetached(ctx, codeBin, ['--', folder]);
    await focusFolder(ctx, folder, before);
  },
});
