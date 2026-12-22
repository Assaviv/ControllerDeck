import { z } from 'zod';

// What Claude Code waits for, in full (09/05). It is not part of the `claude` status value,
// which goes to every tile: a phone gets a request only while its sheet shows that session.

/** Most characters of a request that are sent; a longer one is cut and says so. */
export const CLAUDE_REQUEST_LIMITS = {
  /** A command, an address, an MCP call, a question with its options. */
  text: 4_000,
  /** A file change. */
  change: 16_000,
  /** The name of a tool or field. */
  name: 128,
  fields: 32,
  questions: 4,
  options: 8,
} as const;
const L = CLAUDE_REQUEST_LIMITS;

const sessionId = z.string().min(1).max(128);
const askId = z.string().min(1).max(64);

/** The text is raw: the deck makes invisible characters visible. */
export const ClaudeRequest = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('permission'),
    tool: z.string().min(1).max(L.name),
    /** Every field of the tool's input. */
    fields: z
      .array(z.strictObject({ name: z.string().max(L.name), text: z.string().max(L.change) }))
      .max(L.fields),
    /** Something didn't fit: this is only the start. */
    cut: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('question'),
    questions: z
      .array(
        z.strictObject({
          header: z.string().max(L.text).optional(),
          question: z.string().max(L.text),
          multiSelect: z.boolean(),
          options: z
            .array(
              z.strictObject({
                label: z.string().max(L.text),
                description: z.string().max(L.text).optional(),
                preview: z.string().max(L.text).optional(),
              }),
            )
            .max(L.options),
        }),
      )
      .max(L.questions),
    cut: z.boolean(),
  }),
]);
export type ClaudeRequest = z.infer<typeof ClaudeRequest>;

/** C→S: the sheet shows this session now; null = it is closed. One session per connection. */
export const ClaudeWatch = z.strictObject({
  type: z.literal('claude.watch'),
  sessionId: sessionId.nullable(),
});
export type ClaudeWatch = z.infer<typeof ClaudeWatch>;

/** S→C: the oldest open request of the watched session. Sent after `claude.watch` and on every
 * change. */
export const ClaudeAskMessage = z.strictObject({
  type: z.literal('claude.ask'),
  sessionId,
  /** How many are open. */
  total: z.number().int().min(0),
  /** Missing = nothing is open. */
  ask: z
    .strictObject({
      askId,
      /** The type of the subagent that asks; missing = the main conversation. */
      agent: z.string().max(L.name).optional(),
      request: ClaudeRequest,
      /** What this phone may answer now: anything, or only "Deny". Missing = nothing. */
      answer: z.enum(['all', 'deny']).optional(),
    })
    .optional(),
  /** This phone has the right to answer. */
  right: z.literal(true).optional(),
  /** The request shown until now has ended: answered there. */
  ended: z.enum(['pc', 'phone']).optional(),
});
export type ClaudeAskMessage = z.infer<typeof ClaudeAskMessage>;

/**
 * C→S: the answer to the request that this connection was sent last. A decision, or for a
 * question the labels picked, one list per question. Never a command, an input or a text: the
 * daemon builds what Claude Code gets.
 */
export const ClaudeAnswer = z
  .strictObject({
    type: z.literal('claude.answer'),
    askId,
    decision: z.enum(['allow', 'deny']).optional(),
    labels: z
      .array(z.array(z.string().max(L.text)).max(L.options))
      .max(L.questions)
      .optional(),
  })
  .refine((m) => (m.decision === undefined) !== (m.labels === undefined), {
    message: 'Exactly one of decision or labels',
  });
export type ClaudeAnswer = z.infer<typeof ClaudeAnswer>;

// The right to answer belongs to a paired device, and only a code shown on the PC gives it. It
// is not a setting in the config, because a phone can change that. The reply is `devices`.

/** C→S: show a code on the PC. */
export const ClaudeAnswersRequest = z.strictObject({ type: z.literal('claude.answers.request') });
/** C→S: the code; gives the right to the device that sends it. */
export const ClaudeAnswersConfirm = z.strictObject({
  type: z.literal('claude.answers.confirm'),
  code: z.string().regex(/^\d{6}$/),
});
export type ClaudeAnswersConfirm = z.infer<typeof ClaudeAnswersConfirm>;
/** C→S: takes the right away from any device. Needs no code. */
export const ClaudeAnswersOff = z.strictObject({
  type: z.literal('claude.answers.off'),
  deviceId: z.string().min(1).max(64),
});
export type ClaudeAnswersOff = z.infer<typeof ClaudeAnswersOff>;
