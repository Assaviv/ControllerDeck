import type { z } from 'zod';
import type { FastifyBaseLogger } from 'fastify';
import type { Runner } from '../exec.js';

export interface ConnectorContext {
  /** argv-only process runner (no shell). */
  run: Runner;
  log: FastifyBaseLogger;
}

export interface Connector<P extends z.ZodType = z.ZodType> {
  id: string;
  title: string;
  category: string;
  params: P;
  run: (params: z.infer<P>, ctx: ConnectorContext) => Promise<void>;
}

/** Minimal stand-in for the real framework that arrives in 02-core-connectors/01. */
export function defineConnector<P extends z.ZodType>(c: Connector<P>): Connector<P> {
  return c;
}
