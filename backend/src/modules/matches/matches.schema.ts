import { z } from 'zod';

export const matchIdParamsSchema = z.object({
  id: z.string().trim().min(1, 'Match ID is required').max(100),
});

export const ballsQuerySchema = z.object({
  since: z
    .preprocess((val) => {
      if (val === undefined || val === '') return 0;
      return val;
    }, z.coerce.number().int('since must be an integer').min(0, 'since must be >= 0'))
    .default(0),
  edition: z.preprocess(
    (value) => value === undefined || value === '' ? undefined : value,
    z.coerce.number().int().positive().optional(),
  ),
});

export const extraTypeSchema = z.enum(['NONE', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE']);

export const dismissalTypeSchema = z.enum([
  'NONE',
  'BOWLED',
  'CAUGHT',
  'LBW',
  'RUN_OUT',
  'STUMPED',
  'HIT_WICKET',
]);

export const simulateBodySchema = z
  .object({
    action: z.enum(['ball', 'start_simulator', 'stop_simulator', 'status']).optional(),
    batterRuns: z.number().int().min(0).max(6).optional(),
    extraType: extraTypeSchema.optional(),
    extraRuns: z.number().int().min(0).max(7).optional(),
    isWicket: z.boolean().optional(),
    dismissalType: dismissalTypeSchema.optional(),
    dismissedPlayerId: z.string().trim().min(1).optional(),
    fielderId: z.string().trim().min(1).optional(),
    nextBowlerId: z.string().trim().min(1).optional(),
  })
  .optional()
  .default({});

export type MatchIdParams = z.infer<typeof matchIdParamsSchema>;
export type BallsQuery = z.infer<typeof ballsQuerySchema>;
export type SimulateBody = z.infer<typeof simulateBodySchema>;
