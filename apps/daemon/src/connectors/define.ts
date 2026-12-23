import type { z } from 'zod';
import type { FastifyBaseLogger } from 'fastify';
import type { ChoiceReasons, OptionItem, Widget } from '@controllerdeck/protocol';
import type { Exec } from '../exec.js';
import type { PartName, Platform } from '../platform/platform.js';

// Lets connectors write `.meta({ widget: 'app-picker' })` with type checking.
declare module 'zod' {
  interface GlobalMeta {
    widget?: Widget;
  }
}

export interface ConnectorContext {
  /**
   * argv-only process runner: `shell: false`, 10s default timeout, logged. Only for what is the
   * same on every PC (git, the user's scripts); the rest goes through `platform`.
   */
  exec: Exec;
  /**
   * What this PC can do: `need(ctx.platform.audio)` gives the part's functions, or throws the
   * reason it isn't there. Read it on every use, because a part can come and go.
   */
  platform: Platform;
  /** Opens a URL, file or folder with the default handler. */
  open(target: string): Promise<void>;
  /** Shows a desktop notification. */
  notify(text: string): Promise<void>;
  /**
   * Asks the phone that invoked for a line of text (max 2000 chars). Waits up to 60s.
   * Cancel, timeout or disconnect throw `ConnectorError('cancelled')`, which the deck shows
   * as neutral (no error vibration): just let it propagate.
   */
  promptOnPhone(title: string, opts?: { placeholder?: string }): Promise<string>;
  /**
   * Runs another connector with this same ctx (used by `flow.sequence`). Params are parsed
   * through the registry first; a bad step throws `ConnectorError`. Bound by
   * `registry.withSteps(ctx)`; outside it, it throws `steps_unavailable`.
   */
  runStep(connector: string, params: unknown): Promise<void>;
  log: FastifyBaseLogger;
}

/** Handed to `ConnectorDef.validate`: checks a nested action one level deeper. */
export interface ValidationScope {
  /** Nesting depth of the connector being validated: 0 = the tile's own action. */
  depth: number;
  /** Validates a nested `{connector, params}` through the registry (recursively). */
  validate(connector: string, params: unknown): { ok: true } | { ok: false; error: string };
}

/** Returns the choices for one picker field. */
export type OptionsProvider = (ctx: ConnectorContext) => Promise<OptionItem[]>;

/** Field names of an object schema's input, or plain strings for non-object schemas. */
type FieldOf<P extends z.ZodType> =
  z.input<P> extends Record<string, unknown> ? Extract<keyof z.input<P>, string> : string;

export interface ConnectorDef<P extends z.ZodType = z.ZodType> {
  /** `area.action`, e.g. `web.open`. Must be unique; duplicates throw at startup. */
  id: string;
  title: string;
  /** Builder grouping, e.g. `Web`, `Keys`, `Apps`. */
  category: string;
  /** Icon name for the deck (lucide-style), e.g. `globe`. */
  icon: string;
  description: string;
  /**
   * Parts of the platform it can't do without. While one is missing the action stays in the
   * catalog with the reason, and invoking it answers with that reason instead of running it.
   */
  needs?: readonly PartName[];
  /**
   * What it can't do although those parts are there: a reason for the whole action, or one per
   * value of a field (`{ action: { minimize: 'Not available on Sway' } }`).
   */
  limits?: (platform: Platform) => string | ChoiceReasons | undefined;
  /** Use `z.strictObject`. `.describe()` = field label; `.meta({ widget })` = UI hint. */
  params: P;
  /** Picker data for fields, so the builder never asks for a raw path or id. */
  options?: Partial<Record<FieldOf<P>, OptionsProvider>>;
  /**
   * Extra checks that need the registry (e.g. `flow.sequence`'s steps). Runs after the zod
   * schema inside `registry.parse`, so `invoke` and `validateAction` both get it. Return an
   * error string to reject.
   */
  validate?: (params: z.output<P>, scope: ValidationScope) => string | undefined;
  /**
   * One run at a time per tile: a second press while it runs gets `ok:false, 'busy'`.
   * Enforced by the invoker (keyed by tile id, or connector + params for direct invokes).
   */
  singleFlight?: boolean;
  /**
   * Throw `ConnectorError` for a message the phone should show; anything else → `failed`.
   * Return `{ output }` to send text back to the deck in the `result` (max 64 KiB).
   */
  run: (params: z.output<P>, ctx: ConnectorContext) => Promise<RunResult | void>;
}

export interface RunResult {
  output?: string;
}

const BRAND = Symbol.for('controllerdeck.connector');

export type Connector<P extends z.ZodType = z.ZodType> = ConnectorDef<P> & {
  readonly [BRAND]: true;
};

/** Defines a connector with params types inferred from its zod schema. */
export function defineConnector<P extends z.ZodType>(def: ConnectorDef<P>): Connector<P> {
  return Object.freeze({ ...def, [BRAND]: true as const });
}

export function isConnector(value: unknown): value is Connector {
  return typeof value === 'object' && value !== null && BRAND in value;
}

/** The user cancelled (or ignored) a prompt. The deck treats this error as neutral. */
export const CANCELLED = 'cancelled';

/** An error whose message is safe and useful to show on the phone (max 200 chars). */
export class ConnectorError extends Error {
  override name = 'ConnectorError';
}
