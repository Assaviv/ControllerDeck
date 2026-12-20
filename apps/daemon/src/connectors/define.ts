import type { z } from 'zod';
import type { FastifyBaseLogger } from 'fastify';
import type { OptionItem, Widget } from '@controllerdeck/protocol';
import type { ExecOptions, ExecResult } from '../exec.js';
import type { ShellApi } from '../dbus/shell.js';

// Lets connectors write `.meta({ widget: 'app-picker' })` with type checking.
declare module 'zod' {
  interface GlobalMeta {
    widget?: Widget;
  }
}

export interface ConnectorContext {
  /** argv-only process runner: `shell: false`, 10s default timeout, logged. */
  exec(cmd: string, args: readonly string[], opts?: ExecOptions): Promise<ExecResult>;
  /** Opens a URL, file or folder with the default handler (`gio open`). */
  open(target: string): Promise<void>;
  /** Shows a desktop notification. */
  notify(text: string): Promise<void>;
  /**
   * Asks the phone that invoked for a line of text. Resolves to null when cancelled.
   * Stub until 02/04 wires it to the invoking socket: it throws `prompt_unavailable`.
   */
  promptOnPhone(title: string, opts?: { placeholder?: string }): Promise<string | null>;
  log: FastifyBaseLogger;
  /**
   * The GNOME extension (04/03). Undefined when the daemon runs without a shell client
   * (tests, non-GNOME); check `available` before calling. Window connectors use
   * `requireShell()` from `window/window.connector.ts`.
   */
  shell?: ShellApi;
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
  /** Use `z.strictObject`. `.describe()` = field label; `.meta({ widget })` = UI hint. */
  params: P;
  /** Picker data for fields, so the builder never asks for a raw path or id. */
  options?: Partial<Record<FieldOf<P>, OptionsProvider>>;
  /** Throw `ConnectorError` for a message the phone should show; anything else → `failed`. */
  run: (params: z.output<P>, ctx: ConnectorContext) => Promise<void>;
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

/** An error whose message is safe and useful to show on the phone (max 200 chars). */
export class ConnectorError extends Error {
  override name = 'ConnectorError';
}
