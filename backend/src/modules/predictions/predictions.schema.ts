import { z } from 'zod';

export const predictionBucketApiSchema = z.enum(['0-5', '6-10', '11+']);
export type PredictionBucketApi = z.infer<typeof predictionBucketApiSchema>;

export const submitPredictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int('over must be an integer').min(0, 'over must be >= 0').max(19, 'over must be <= 19'),
  bucket: predictionBucketApiSchema,
});

export type SubmitPredictionInput = z.infer<typeof submitPredictionSchema>;
