import { createLinuxPlatform, type LinuxOptions } from './linux/index.js';
import type { Platform } from './platform.js';

export * from './platform.js';

export type PlatformOptions = Omit<LinuxOptions, 'desktop'>;

/**
 * The desktop to build for: `gnome`, the first name on the list of another one, or undefined
 * when nothing says. `XDG_CURRENT_DESKTOP` is a list such as `ubuntu:GNOME`.
 */
export function desktopName(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const names = (env.CONTROLLERDECK_DESKTOP || env.XDG_CURRENT_DESKTOP || '')
    .toLowerCase()
    .split(':')
    .filter(Boolean);
  return names.includes('gnome') ? 'gnome' : names[0]?.slice(0, 64);
}

/** The platform for this PC. Creating it starts nothing. */
export function createPlatform(
  opts: PlatformOptions,
  os: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): Platform {
  if (os !== 'linux') throw new Error(`ControllerDeck does not support ${os} yet`);
  return createLinuxPlatform({ ...opts, desktop: desktopName(env) });
}
