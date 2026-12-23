import { z } from 'zod';
import { ConnectorId } from './ids.js';
import { Config } from './config.js';
import { Catalog, CatalogOptions, CatalogOptionsResult } from './catalog.js';
import { PromptRequest, PromptResponse } from './prompt.js';
import { StatePatch, StateSubscribe, StateUnsubscribe } from './status.js';
import { SliderError, SliderSet } from './slider.js';
import {
  Devices,
  DevicesList,
  DevicesRevoke,
  Health,
  HealthGet,
  History,
  HistoryGet,
  HistoryList,
  HistoryVersion,
} from './admin.js';
import {
  ClaudeAnswer,
  ClaudeAnswersConfirm,
  ClaudeAnswersOff,
  ClaudeAnswersRequest,
  ClaudeAskMessage,
  ClaudeWatch,
} from './claude-ask.js';
import { InputButton, InputPointer, InputScroll, InputText } from './input.js';

export { ConnectorId };

// All messages are strict objects: unknown fields are rejected, not stripped.

const reqId = z.string().min(1).max(64);
const deviceId = z.string().min(1).max(64);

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

// ---------- Config sync (03/02). Whole-document replacement with an optimistic rev. ----------

export const ConfigGet = z.strictObject({ type: z.literal('config.get') });

export const ConfigPut = z.strictObject({
  type: z.literal('config.put'),
  /** Validated by the daemon (schema + every tile action) before it is saved. */
  config: z.unknown(),
  expectedRev: z.number().int().min(0),
});

export const ClientMessage = z.discriminatedUnion('type', [
  Hello,
  PairRequest,
  PairConfirm,
  Invoke,
  ConfigGet,
  ConfigPut,
  CatalogOptions,
  PromptResponse,
  StateSubscribe,
  StateUnsubscribe,
  SliderSet,
  DevicesList,
  DevicesRevoke,
  HistoryList,
  HistoryGet,
  HealthGet,
  InputPointer,
  InputButton,
  InputScroll,
  InputText,
  ClaudeWatch,
  ClaudeAnswer,
  ClaudeAnswersRequest,
  ClaudeAnswersConfirm,
  ClaudeAnswersOff,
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

/**
 * The code that `pair.request` or `claude.answers.request` asked for is in the terminal the daemon
 * runs in, because the PC can't show notifications. Not sent for a notification, the usual case.
 */
export const CodeShown = z.strictObject({
  type: z.literal('code.shown'),
  where: z.literal('terminal'),
});

/** Where the PC shows a one-time code. */
export type CodePlace = 'notification' | 'terminal';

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
  /** Text for the deck to show (script stdout, clipboard text). Max 64 KiB. */
  output: z.string().max(65536).optional(),
});

export const ErrorMessage = z.strictObject({
  type: z.literal('error'),
  code: z.string().max(64),
  message: z.string().max(200).optional(),
});

/** Reply to `config.get`. */
export const ConfigMessage = z.strictObject({ type: z.literal('config'), config: Config });

/** `config.put` was saved; `rev` is the new revision. */
export const ConfigOk = z.strictObject({
  type: z.literal('config.ok'),
  rev: z.number().int().min(0),
});

/** `config.put` had a stale `expectedRev`. `current` is the config on the PC. */
export const ConfigConflict = z.strictObject({
  type: z.literal('config.conflict'),
  current: Config,
});

/** `config.put` failed validation. Nothing was saved. */
export const ConfigInvalid = z.strictObject({
  type: z.literal('config.invalid'),
  error: z.string().max(500),
});

/** Broadcast to every authenticated socket after a put or a hand edit of config.json. */
export const ConfigUpdated = z.strictObject({ type: z.literal('config.updated'), config: Config });

/**
 * The focused window on the PC, as its desktop reports it.
 * `id` is an opaque string: a decimal number on GNOME (uint64, it can exceed 2^53), a UUID on KDE.
 */
export const WindowInfo = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  wmClass: z.string().max(256).nullable(),
  appId: z.string().max(256).nullable(),
  title: z.string().max(1024),
  /** Friendly app name from its .desktop file ("Visual Studio Code"); filled in by the daemon. */
  appName: z.string().max(256).nullable().optional(),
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

export const ServerMessage = z.discriminatedUnion('type', [
  HelloOk,
  PairOk,
  CodeShown,
  AuthFailed,
  Result,
  ErrorMessage,
  ConfigMessage,
  ConfigOk,
  ConfigConflict,
  ConfigInvalid,
  ConfigUpdated,
  Catalog,
  CatalogOptionsResult,
  PromptRequest,
  Context,
  StatePatch,
  SliderError,
  Devices,
  History,
  HistoryVersion,
  Health,
  ClaudeAskMessage,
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
export type ConfigGet = z.infer<typeof ConfigGet>;
export type ConfigPut = z.infer<typeof ConfigPut>;
export type ConfigMessage = z.infer<typeof ConfigMessage>;
export type ConfigOk = z.infer<typeof ConfigOk>;
export type ConfigConflict = z.infer<typeof ConfigConflict>;
export type ConfigInvalid = z.infer<typeof ConfigInvalid>;
export type ConfigUpdated = z.infer<typeof ConfigUpdated>;
