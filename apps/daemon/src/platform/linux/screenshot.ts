import { CANCELLED, ConnectorError } from '../../connectors/define.js';
import type { LinuxDeps } from './index.js';
import { interactiveScreenshot } from './portal.js';
import { sendCombo } from './ydotool.js';

/** The deck waits 130 s for this connector. */
const TOOL_MS = 120_000;

/** The whole screen through GNOME Shell's D-Bus API. False if the call failed (often denied). */
async function wholeScreen({ exec, log }: LinuxDeps): Promise<boolean> {
  const dest = ['--session', '--dest', 'org.gnome.Shell.Screenshot'];
  const path = ['--object-path', '/org/gnome/Shell/Screenshot'];
  const method = ['--timeout', '10', '--method', 'org.gnome.Shell.Screenshot.Screenshot'];
  // Relative filename → saved in $XDG_PICTURES_DIR.
  const args = ['false', 'true', `ControllerDeck-${Date.now()}.png`];
  try {
    const { stdout } = await exec('gdbus', ['call', ...dest, ...path, ...method, ...args]);
    return stdout.trimStart().startsWith('(true');
  } catch (err) {
    log.info({ err }, 'screenshot over D-Bus failed, trying the Print key');
    return false;
  }
}

/** The screenshot tool is on the screen: pressing the button again must not open a second one. */
let toolOpen = false;

/** Succeeds only once a screenshot was really taken: the deck then says so. */
async function withTool(deps: LinuxDeps): Promise<void> {
  if (toolOpen) throw new ConnectorError(CANCELLED);
  toolOpen = true;
  try {
    const result = await interactiveScreenshot(TOOL_MS);
    if (result === 'taken') return;
    if (result === 'failed') {
      deps.log.info('screenshot portal failed, trying the Print key');
      await sendCombo(deps, 'Print');
    }
    // Closed without a screenshot, or opened with a key and nobody can tell how it ended.
    throw new ConnectorError(CANCELLED);
  } finally {
    toolOpen = false;
  }
}

export async function screenshot(deps: LinuxDeps, mode: 'interactive' | 'screen'): Promise<void> {
  if (mode === 'interactive') return withTool(deps);
  // GNOME: Shift+Print captures the full screen.
  if (!(await wholeScreen(deps))) await sendCombo(deps, 'Shift+Print');
}
