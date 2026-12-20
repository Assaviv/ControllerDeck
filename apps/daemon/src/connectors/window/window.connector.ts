import { z } from 'zod';
import type { OptionItem } from '@controllerdeck/protocol';
import { ConnectorError, defineConnector, type ConnectorContext } from '../define.js';
import type { ShellApi, WindowActionName } from '../../dbus/shell.js';

// Window connectors (04/03). They talk to the GNOME extension through `ctx.shell`
// (a `ShellClient` in production, a fake in tests). Workspaces are 1-based for the user
// and 0-based on D-Bus.

export const SHELL_INACTIVE = 'GNOME extension not active';

/** Returns `ctx.shell`, or throws the phone-facing "not active" error. */
export function requireShell(ctx: ConnectorContext): ShellApi {
  if (!ctx.shell?.available) throw new ConnectorError(SHELL_INACTIVE);
  return ctx.shell;
}

/**
 * Runs `fn` against the shell. A failed D-Bus call (the extension vanished between the
 * check and the call, a timeout) becomes the same short "not active" error.
 */
async function withShell<T>(ctx: ConnectorContext, fn: (s: ShellApi) => Promise<T>): Promise<T> {
  const shell = requireShell(ctx);
  try {
    return await fn(shell);
  } catch (err) {
    if (err instanceof ConnectorError) throw err;
    ctx.log.warn({ err }, 'shell call failed');
    throw new ConnectorError(SHELL_INACTIVE);
  }
}

const check = (ok: boolean, message: string) => {
  if (!ok) throw new ConnectorError(message);
};

const appId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9._-]+$/, 'Not an app id')
  .describe('App')
  .meta({ widget: 'app-picker' });

const workspace = z.number().int().min(1).max(10).describe('Workspace');

/** "org.gnome.Ptyxis.desktop" → "Ptyxis", "code.desktop" → "Code". */
export function appLabel(id: string): string {
  const last =
    id
      .replace(/\.desktop$/, '')
      .split('.')
      .pop() || id;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

/**
 * App choices from the windows that are open now (one per app id).
 * shortcut: installed apps that aren't running come from the `.desktop` scanner
 * (feat/core-connectors-03); merge its list here once that lands.
 */
async function openApps(ctx: ConnectorContext): Promise<OptionItem[]> {
  const windows = await withShell(ctx, (s) => s.listWindows());
  const seen = new Map<string, OptionItem>();
  for (const w of windows) {
    if (w.appId && !seen.has(w.appId))
      seen.set(w.appId, { value: w.appId, label: appLabel(w.appId) });
  }
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
}

async function activeWindowId(s: ShellApi): Promise<string> {
  const win = await s.activeWindow();
  if (!win) throw new ConnectorError('No active window');
  return win.id;
}

export const focusApp = defineConnector({
  id: 'window.focus-app',
  title: 'Switch to app',
  category: 'Windows',
  icon: 'app-window',
  description: 'Bring an app to the front, or launch it if it is not running.',
  params: z.strictObject({ app: appId }),
  options: { app: openApps },
  run: async ({ app }, ctx) => {
    const ok = await withShell(ctx, (s) => s.focusApp(app));
    check(ok, `App not found: ${app}`);
  },
});

export const cycleApp = defineConnector({
  id: 'window.cycle-app',
  title: "Cycle app's windows",
  category: 'Windows',
  icon: 'layers',
  description: "Go to the app's next window; focuses or launches it first if needed.",
  params: z.strictObject({ app: appId }),
  options: { app: openApps },
  run: async ({ app }, ctx) => {
    const ok = await withShell(ctx, (s) => s.cycleApp(app));
    check(ok, `App not found: ${app}`);
  },
});

const ACTIONS = [
  'maximize',
  'unmaximize',
  'minimize',
  'close',
  'fullscreen',
] as const satisfies readonly WindowActionName[];

export const windowAction = defineConnector({
  id: 'window.action',
  title: 'Window action',
  category: 'Windows',
  icon: 'maximize',
  description: 'Maximize, unmaximize, minimize, close or toggle fullscreen on the active window.',
  params: z.strictObject({ action: z.enum(ACTIONS).describe('Action') }),
  run: async ({ action }, ctx) => {
    const ok = await withShell(ctx, async (s) => s.windowAction(await activeWindowId(s), action));
    check(ok, 'The window is gone');
  },
});

export const moveToWorkspace = defineConnector({
  id: 'window.move-to-workspace',
  title: 'Move window to workspace',
  category: 'Windows',
  icon: 'move-right',
  description: 'Move the active window to a workspace, optionally following it there.',
  params: z.strictObject({
    workspace,
    follow: z.boolean().default(false).describe('Follow the window'),
  }),
  run: async ({ workspace, follow }, ctx) => {
    await withShell(ctx, async (s) => {
      const id = await activeWindowId(s);
      check(await s.moveToWorkspace(id, workspace - 1), `Workspace ${workspace} doesn't exist`);
      // Activating the window also switches to its workspace.
      if (follow) check(await s.focusWindow(id), 'The window is gone');
    });
  },
});

export const switchWorkspace = defineConnector({
  id: 'window.switch-workspace',
  title: 'Switch workspace',
  category: 'Windows',
  icon: 'columns-3',
  description: 'Go to a workspace by number, or to the one on the left or right.',
  // `{workspace}` or `{direction}`. A flat object with a refine rather than a union, so the
  // builder gets a plain object schema to draw.
  params: z
    .strictObject({
      workspace: workspace.optional(),
      direction: z.enum(['left', 'right']).optional().describe('Direction'),
    })
    .refine((p) => (p.workspace === undefined) !== (p.direction === undefined), {
      message: 'Set either workspace or direction',
    }),
  run: async (params, ctx) => {
    await withShell(ctx, async (s) => {
      if (params.workspace !== undefined) {
        check(
          await s.switchWorkspace(params.workspace - 1),
          `Workspace ${params.workspace} doesn't exist`,
        );
        return;
      }
      // shortcut: the extension has no "current workspace" getter, so this goes by the
      // focused window. Add GetWorkspaces() to the extension if this proves too weak.
      const win = await s.activeWindow();
      if (!win || win.workspace < 0) {
        throw new ConnectorError('Focus a window first to switch left or right');
      }
      const target = win.workspace + (params.direction === 'left' ? -1 : 1);
      check(
        target >= 0 && (await s.switchWorkspace(target)),
        `No workspace to the ${params.direction}`,
      );
    });
  },
});
