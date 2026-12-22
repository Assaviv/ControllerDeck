import { createContext, type ContextDeps } from '../connectors/context.js';
import { createLinuxPlatform, type LinuxOptions } from '../platform/linux/index.js';
import type { Platform } from '../platform/platform.js';

const quiet = { info: () => {}, warn: () => {} };

/** The Linux platform with every tool installed, whatever this machine has. */
export const testPlatform = (opts: Partial<LinuxOptions> = {}): Platform =>
  createLinuxPlatform({
    log: quiet,
    desktop: 'gnome',
    find: (name) => `/usr/bin/${name}`,
    ...opts,
  });

/** `createContext` on `testPlatform`, with the same log and runner. */
export const testContext = (deps: Omit<ContextDeps, 'platform'> & { platform?: Platform }) =>
  createContext({ platform: testPlatform({ log: deps.log, run: deps.run }), ...deps });
