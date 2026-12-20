import { z } from 'zod';

// Prompt-on-phone (02/04): a connector asks the invoking phone for a line of text.

export const PROMPT_TEXT_MAX = 2000;

const promptId = z.string().min(1).max(64);

/** S→C: show a text prompt. Sent only to the socket whose `invoke` is waiting on it. */
export const PromptRequest = z.strictObject({
  type: z.literal('prompt.request'),
  promptId,
  title: z.string().min(1).max(100),
  placeholder: z.string().max(100).optional(),
});

/** C→S: the typed text, or null when the user cancelled. */
export const PromptResponse = z.strictObject({
  type: z.literal('prompt.response'),
  promptId,
  text: z.string().max(PROMPT_TEXT_MAX).nullable(),
});

export type PromptRequest = z.infer<typeof PromptRequest>;
export type PromptResponse = z.infer<typeof PromptResponse>;
