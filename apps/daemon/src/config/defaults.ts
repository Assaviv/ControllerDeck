import type { Config } from '@controllerdeck/protocol';
import { starterConfig } from './starter.js';

/** Written on first run when no config file exists: the "Dev" starter profile (03/06). */
export function defaultConfig(): Config {
  return starterConfig();
}
