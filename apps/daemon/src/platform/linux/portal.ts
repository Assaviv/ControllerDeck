import { randomBytes } from 'node:crypto';
import dbus from 'dbus-next';
import { guardStream } from './bus-guard.js';

// Screenshots through the desktop portal, the way sandboxed apps take them. GNOME Shell refuses
// its own screenshot API to other programs, but answers the portal, which also says how it ended.

export const PORTAL_NAME = 'org.freedesktop.portal.Desktop';
export const PORTAL_PATH = '/org/freedesktop/portal/desktop';
const BUS = 'org.freedesktop.DBus';

/** `failed`: the portal is missing, or could not show the tool. */
export type ScreenshotResult = 'taken' | 'cancelled' | 'failed';

/** Opens the desktop's screenshot tool and waits until the user took one or closed it. */
export async function interactiveScreenshot(
  timeoutMs: number,
  bus: dbus.MessageBus = dbus.sessionBus(),
): Promise<ScreenshotResult> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<ScreenshotResult>((resolve, reject) => {
      // Also keeps an 'error' on the bus from crashing the daemon.
      bus.on('error', reject);
      guardStream(bus, () => reject(new Error('session bus closed')));
      timer = setTimeout(() => resolve('cancelled'), timeoutMs);
      ask(bus, resolve).catch(reject);
    });
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
    bus.disconnect();
  }
}

async function ask(bus: dbus.MessageBus, done: (r: ScreenshotResult) => void) {
  const call = (destination: string, path: string, iface: string, member: string) =>
    new dbus.Message({ destination, path, interface: iface, member });
  // The bus name, which the reply's path is made of, is known after the first call.
  await bus.call(call(BUS, '/org/freedesktop/DBus', BUS, 'GetId'));
  const token = `controllerdeck_${randomBytes(8).toString('hex')}`;
  const sender = String((bus as unknown as { name: string }).name)
    .slice(1)
    .replaceAll('.', '_');
  const request = `${PORTAL_PATH}/request/${sender}/${token}`;

  // Listening first: the answer may come right after the call.
  bus.on('message', (m: dbus.Message) => {
    if (m.path !== request || m.member !== 'Response') return;
    const code = (m.body as unknown[])[0];
    done(code === 0 ? 'taken' : code === 1 ? 'cancelled' : 'failed');
  });
  const match = call(BUS, '/org/freedesktop/DBus', BUS, 'AddMatch');
  match.signature = 's';
  match.body = [
    `type='signal',interface='org.freedesktop.portal.Request',member='Response',path='${request}'`,
  ];
  await bus.call(match);

  const shot = call(PORTAL_NAME, PORTAL_PATH, 'org.freedesktop.portal.Screenshot', 'Screenshot');
  shot.signature = 'sa{sv}';
  shot.body = [
    '',
    {
      handle_token: new dbus.Variant('s', token),
      interactive: new dbus.Variant('b', true),
    },
  ];
  await bus.call(shot);
}
