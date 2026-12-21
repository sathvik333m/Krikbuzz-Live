import { z } from 'zod';

export const createChatMessageSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty')
    .max(500, 'Message must be 500 characters or fewer'),
});

export const chatHistoryQuerySchema = z.object({
  limit: z
    .preprocess((val) => {
      if (val === undefined || val === '') return 50;
      return val;
    }, z.coerce.number().int().min(1).max(100))
    .default(50),
});

export type CreateChatMessageInput = z.infer<typeof createChatMessageSchema>;
export type ChatHistoryQuery = z.infer<typeof chatHistoryQuerySchema>;
