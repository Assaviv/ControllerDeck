import { z } from 'zod';
import { ConnectorError, defineConnector, type ConnectorContext } from '../define.js';

const DEST = ['--session', '--dest', 'org.gnome.Shell.Screenshot'];
const PATH = ['--object-path', '/org/gnome/Shell/Screenshot'];
const IFACE = 'org.gnome.Shell.Screenshot';

/** Calls GNOME Shell's screenshot D-Bus API. Returns false if the call failed (often denied). */
async function viaDbus(mode: 'interactive' | 'screen', ctx: ConnectorContext): Promise<boolean> {
  const args =
    mode === 'screen'
      ? // Relative filename → saved in $XDG_PICTURES_DIR.
        [`${IFACE}.Screenshot`, 'false', 'true', `ControllerDeck-${Date.now()}.png`]
      : [`${IFACE}.InteractiveScreenshot`];
  try {
    const { stdout } = await ctx.exec(
      'gdbus',
      ['call', ...DEST, ...PATH, '--timeout', '120', '--method', ...args],
      { timeoutMs: 125_000 },
    );
    return stdout.trimStart().startsWith('(true');
  } catch (err) {
    ctx.log.info({ err }, 'screenshot over D-Bus failed, trying the Print key');
    return false;
  }
}

/** Key fallback; set by `fallbackKeys` so the keys helper can be swapped in tests. */
export const fallbackKeys = {
  press: async (_combo: string, _ctx: ConnectorContext): Promise<void> => {
    throw new ConnectorError('screenshot failed (GNOME denied it and keys are unavailable)');
  },
};

export const systemScreenshot = defineConnector({
  id: 'system.screenshot',
  title: 'Screenshot',
  category: 'System',
  icon: 'camera',
  description: 'Take a screenshot of the whole screen, or open the GNOME screenshot tool.',
  params: z.strictObject({
    mode: z.enum(['interactive', 'screen']).default('interactive').describe('Mode'),
  }),
  run: async ({ mode }, ctx) => {
    if (await viaDbus(mode, ctx)) return;
    // GNOME: Print opens the screenshot UI, Shift+Print captures the full screen.
    await fallbackKeys.press(mode === 'screen' ? 'Shift+Print' : 'Print', ctx);
  },
});
