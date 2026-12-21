import type { StatusLog, StatusProvider } from './hub.js';
import { cpuProvider, memProvider } from './sys.js';
import { mediaProvider } from './media.js';
import { volumeProvider } from './volume.js';
import { gitProvider } from './git.js';

export { StatusHub, MAX_KEYS_PER_SOCKET, type StatusProvider } from './hub.js';

export function defaultStatusProviders(log: StatusLog): StatusProvider[] {
  return [
    cpuProvider(),
    memProvider(),
    mediaProvider({ log }),
    volumeProvider(undefined, log),
    gitProvider(),
  ];
}
