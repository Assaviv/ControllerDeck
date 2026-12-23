import { createContext, type ContextDeps } from '../connectors/context.js';
import { createLinuxPlatform, type LinuxOptions } from '../platform/linux/index.js';
import type { InputEvent } from '../platform/linux/events.js';
import { createPointer } from '../platform/linux/pointer.js';
import {
  PART_NAMES,
  type Part,
  type Parts,
  type Platform,
  type Pointer,
} from '../platform/platform.js';

const quiet = { info: () => {}, warn: () => {} };

/** The Linux platform with every tool installed, whatever this machine has. */
export const testPlatform = (opts: Partial<LinuxOptions> = {}): Platform =>
  createLinuxPlatform({
    log: quiet,
    desktop: 'gnome',
    find: (name) => `/usr/bin/${name}`,
    tty: '/nonexistent/tty',
    ...opts,
  });

/** `base` with some parts replaced. A getter in `parts` is read on every use, like the real ones. */
export const withParts = (
  base: Platform,
  parts: { [K in keyof Parts]?: Part<Parts[K]> },
): Platform => Object.create(base, Object.getOwnPropertyDescriptors(parts)) as Platform;

/** A pointer that gives its Linux events to `write`, so that none reaches the session. */
export const recordingPointer = (
  write: (events: readonly InputEvent[]) => void,
): { ok: true; api: Pointer } => ({
  ok: true,
  api: createPointer({ write, close: () => {} }, async () => ({ stdout: '', exitCode: 0 })),
});

/** `createContext` on `testPlatform`, with the same log and runner. */
export const testContext = (deps: Omit<ContextDeps, 'platform'> & { platform?: Platform }) =>
  createContext({ platform: testPlatform({ log: deps.log, run: deps.run }), ...deps });

/** A PC that can do nothing: every part is missing. */
export const barePlatform = (): Platform =>
  withParts(
    testPlatform(),
    Object.fromEntries(PART_NAMES.map((p) => [p, { ok: false, reason: `No ${p} here` }])),
  );
