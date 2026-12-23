import type { Session } from '../platform.js';
import type { LinuxDeps } from './index.js';
import { printOnTerminal } from './own-terminal.js';
import { screenshot } from './screenshot.js';
import { execTool } from './tools.js';

export function createSession(deps: LinuxDeps): Session {
  return {
    lock: async () => {
      await execTool(deps, 'loginctl', ['lock-session']);
    },
    notify: async (title, body) => {
      // `--` so a title starting with "-" is never read as an option.
      await execTool(deps, 'notify-send', ['-a', 'ControllerDeck', '--', title, body]);
    },
    showCode: async (title, body) => {
      try {
        if (deps.desktop !== 'gnome') await findNotifications(deps);
        // Not logged: the code is in the text.
        await deps.run('notify-send', ['-u', 'critical', '-a', 'ControllerDeck', title, body]);
        return 'notification';
      } catch (err) {
        // GNOME always has the service; there a failure means something else.
        const gnome = deps.desktop === 'gnome';
        if (gnome || !(await printOnTerminal(`${title}\n${body}`, deps.tty))) throw err;
        return 'terminal';
      }
    },
    screenshot: (mode) => screenshot(deps, mode),
  };
}

/**
 * Throws when no notification service answers. `notify-send` alone can wait very long for one that
 * can't start here, and the notification could still come up after we gave up. This starts the
 * service without giving it anything to show. GNOME Shell itself is the service on GNOME.
 */
async function findNotifications(deps: LinuxDeps): Promise<void> {
  const bus = ['org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus'];
  const start = ['StartServiceByName', 'su', 'org.freedesktop.Notifications', '0'];
  await deps.run('busctl', ['--user', 'call', ...bus, ...start], { timeoutMs: 3000 });
}
