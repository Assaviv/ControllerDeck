import type { Connector } from './define.js';
import { webOpen } from './web-open.js';

// Replaced by the real registry and catalog in 02-core-connectors/01.
export const connectors = new Map<string, Connector>([[webOpen.id, webOpen as Connector]]);
