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
    })
    .optional(),
  /** The request shown until now has ended, answered on the PC. */
  ended: z.enum(['pc']).optional(),
});
export type ClaudeAskMessage = z.infer<typeof ClaudeAskMessage>;
