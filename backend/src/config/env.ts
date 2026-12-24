import 'dotenv/config';
import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    DATABASE_URL: z.string().optional(),
    REDIS_URL: z.string().optional(),
    JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters').optional(),
    JWT_EXPIRES_IN: z.string().default('7d'),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    DEMO_SIM_INTERVAL_MS: z.coerce.number().int().min(500).max(3000).default(2500),
    ENABLE_DEMO_SIMULATOR: z
      .enum(['true', 'false'])
      .optional()
      .transform((val) => (val === undefined ? undefined : val === 'true')),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
    GEMINI_FALLBACK_MODELS: z.string().default('gemini-3.8-flash'),
    MODERATION_TIMEOUT_MS: z.coerce.number().int().min(500).max(15_000).default(4000),
    AI_COMMENTARY_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(6000),
    AI_ASK_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(8000),
    AI_SUMMARY_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(10_000),
    AI_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(3),
    AI_JOB_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
    ASK_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(15),
    ASK_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    CHAT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
    CHAT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(10_000),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (!data.DATABASE_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_URL'],
          message: 'DATABASE_URL is required in production',
        });
      }
      if (!data.REDIS_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['REDIS_URL'],
          message: 'REDIS_URL is required in production for event fan-out and simulator leadership',
        });
      }
      if (!data.JWT_SECRET || data.JWT_SECRET.length < 32) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message: 'JWT_SECRET must be set and at least 32 characters in production',
        });
      }
      if (data.CORS_ORIGIN.includes('*')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGIN'],
          message: 'Wildcard CORS_ORIGIN is not allowed in production',
        });
      }
      const origins = data.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);
      if (origins.length === 0 || origins.some((origin) => /localhost|127\.0\.0\.1/i.test(origin))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGIN'],
          message: 'Set at least one non-local browser origin in production',
        });
      }
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const resolvedJwtSecret =
  parsed.data.JWT_SECRET ??
  (parsed.data.NODE_ENV === 'test' ? 'test-only-jwt-secret-key-min-32-chars!!' : '');

if (!resolvedJwtSecret) {
  console.error('Invalid environment configuration: JWT_SECRET is required.');
  process.exit(1);
}

export const env = {
  ...parsed.data,
  JWT_SECRET: resolvedJwtSecret,
  corsOrigins: parsed.data.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  geminiModels: Array.from(
    new Set(
      [
        parsed.data.GEMINI_MODEL.trim(),
        ...parsed.data.GEMINI_FALLBACK_MODELS.split(',').map((m) => m.trim()),
      ].filter(Boolean),
    ),
  ),
};

export type Env = typeof env;
