import { z } from 'zod';

export const askQuestionSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, 'Please ask a question (at least 2 characters)')
    .max(300, 'Question must be 300 characters or fewer'),
});

export type AskQuestionInput = z.infer<typeof askQuestionSchema>;
