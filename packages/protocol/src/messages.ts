import { z } from 'zod';
import { Catalog, CatalogOptions, CatalogOptionsResult } from './catalog.js';

// All messages are strict objects: unknown fields are rejected, not stripped.

const reqId = z.string().min(1).max(64);
const deviceId = z.string().min(1).max(64);
/** Connector ids look like `web.open`, `window.focusApp` (camelCase after the first dot). */
export const ConnectorId = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(\.[a-z][A-Za-z0-9-]*)+$/);

// ---------- Client → Server ----------

export const Hello = z.strictObject({
  type: z.literal('hello'),
  v: z.number().int().positive(),
  token: z.string().min(1).max(256).optional(),
});

export const PairRequest = z.strictObject({
  type: z.literal('pair.request'),
  deviceName: z.string().trim().min(1).max(64),
});

export const PairConfirm = z.strictObject({
  type: z.literal('pair.confirm'),
  code: z.string().regex(/^\d{6}$/),
});

/**
 * Run an action: either a catalog connector with params (`params` defaults to `{}` on the
 * daemon), or a tile by id (the daemon resolves its action from the config, 03/01).
 */
export const Invoke = z
  .strictObject({
    type: z.literal('invoke'),
    reqId,
    connector: ConnectorId.optional(),
    params: z.record(z.string(), z.unknown()).optional(),
    tileId: z.string().min(1).max(64).optional(),
  })
  .refine((m) => (m.connector === undefined) !== (m.tileId === undefined), {
    message: 'Exactly one of connector or tileId',
  })
  .refine((m) => m.tileId === undefined || m.params === undefined, {
    message: 'params are not allowed with tileId',
  });

// TODO feature 05: input.pointer, input.scroll, input.text, slider.set
// TODO feature 03: config.get, config.put

export const ClientMessage = z.discriminatedUnion('type', [
  Hello,
  PairRequest,
  PairConfirm,
  Invoke,
  CatalogOptions,
]);

// ---------- Server → Client ----------

export const HelloOk = z.strictObject({
  type: z.literal('hello.ok'),
  deviceId,
});

export const PairOk = z.strictObject({
  type: z.literal('pair.ok'),
  deviceId,
  token: z.string().min(1),
});

/** The `hello` token was missing or is not (or no longer) paired. The client should pair. */
export const AuthFailed = z.strictObject({
  type: z.literal('auth.failed'),
  reason: z.enum(['no_token', 'invalid_token']),
});

export const Result = z.strictObject({
  type: z.literal('result'),
  reqId,
  ok: z.boolean(),
  error: z.string().max(200).optional(),
});

export const ErrorMessage = z.strictObject({
  type: z.literal('error'),
  code: z.string().max(64),
  message: z.string().max(200).optional(),
});

/**
 * The focused window on the PC, as reported by the GNOME extension.
 * `id` is Mutter's uint64 window id as a decimal string (it can exceed 2^53).
 */
export const WindowInfo = z.strictObject({
  id: z.string().regex(/^\d{1,20}$/),
  wmClass: z.string().max(256).nullable(),
  appId: z.string().max(256).nullable(),
  title: z.string().max(1024),
  /** 0-based, or -1 when the window is on all workspaces. */
  workspace: z.number().int().min(-1),
});

/**
 * Active-window context. Sent right after `hello.ok` and whenever the shell's
 * availability or the window's wmClass/appId/title change.
 * `window` is null when nothing has focus or the extension isn't available.
 */
export const Context = z.strictObject({
  type: z.literal('context'),
  shellAvailable: z.boolean(),
  window: WindowInfo.nullable(),
});

// TODO feature 05: state.patch
// TODO feature 03: config.updated

export const ServerMessage = z.discriminatedUnion('type', [
  HelloOk,
  PairOk,
  AuthFailed,
  Result,
  ErrorMessage,
  Context,
  Catalog,
  CatalogOptionsResult,
]);

export type Hello = z.infer<typeof Hello>;
export type PairRequest = z.infer<typeof PairRequest>;
export type PairConfirm = z.infer<typeof PairConfirm>;
export type Invoke = z.infer<typeof Invoke>;
export type ClientMessage = z.infer<typeof ClientMessage>;
export type HelloOk = z.infer<typeof HelloOk>;
export type PairOk = z.infer<typeof PairOk>;
export type AuthFailed = z.infer<typeof AuthFailed>;
export type Result = z.infer<typeof Result>;
export type ErrorMessage = z.infer<typeof ErrorMessage>;
export type WindowInfo = z.infer<typeof WindowInfo>;
export type Context = z.infer<typeof Context>;
export type ServerMessage = z.infer<typeof ServerMessage>;
