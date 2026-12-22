import { z } from 'zod';

// Shared by messages.ts and config.ts. Kept separate so the two can import each other's
// types without an ES module cycle.

/** Ids of profiles, pages and tiles. */
export const Id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

/** Connector ids look like `web.open`, `keys.combo`. */
export const ConnectorId = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/);
