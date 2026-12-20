import { z } from 'zod';

// All messages are strict objects: unknown fields are rejected, not stripped.

const reqId = z.string().min(1).max(64);
const deviceId = z.string().min(1).max(64);
/** Connector ids look like `web.open`, `keys.combo`. */
export const ConnectorId = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/);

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

export const Invoke = z.strictObject({
  type: z.literal('invoke'),
  reqId,
  connector: ConnectorId,
  params: z.record(z.string(), z.unknown()).default({}),
  // TODO 02-core-connectors/01: `invoke{reqId, tileId}` variant. The daemon resolves it with
  // `app.config.resolveTileAction(tileId)` (03/01) and answers ok:false for unknown tiles.
});

// TODO feature 05: input.pointer, input.scroll, input.text, slider.set
// TODO feature 03: config.get, config.put

export const ClientMessage = z.discriminatedUnion('type', [
  Hello,
  PairRequest,
  PairConfirm,
  Invoke,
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

// TODO feature 05: state.patch
// TODO feature 04: context
// TODO feature 03: config.updated
// TODO feature 02: catalog

export const ServerMessage = z.discriminatedUnion('type', [
  HelloOk,
  PairOk,
  AuthFailed,
  Result,
  ErrorMessage,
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
export type ServerMessage = z.infer<typeof ServerMessage>;
