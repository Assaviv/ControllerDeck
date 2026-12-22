import type { Session } from '../platform.js';
import type { LinuxDeps } from './index.js';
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
      // Not logged: the code is in the text.
      await deps.run('notify-send', ['-u', 'critical', '-a', 'ControllerDeck', title, body]);
    },
    screenshot: (mode) => screenshot(deps, mode),
  };
}
