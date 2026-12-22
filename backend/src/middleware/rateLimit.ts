import type { Request, Response, NextFunction } from 'express';
import { env } from '../config/env.js';
import { getRedisClient } from '../db/redis.js';
import { TooManyRequestsError } from '../shared/errors.js';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix?: string;
}

/**
 * In-memory fixed-window rate limiter.
 * Note: Replaced/backed by Redis distributed store when Redis Pub/Sub client is wired in later phases.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, RateLimitBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.keyPrefix ?? 'rl'}:${ip}`;

    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      res.setHeader('X-RateLimit-Limit', String(options.max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - 1)));
      next();
      return;
    }

    if (existing.count >= options.max) {
      const retryAfterSeconds = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfterSeconds)));
      res.setHeader('X-RateLimit-Limit', String(options.max));
      res.setHeader('X-RateLimit-Remaining', '0');
      next(new TooManyRequestsError());
      return;
    }

    existing.count += 1;
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - existing.count)));
    next();
  };
}

export const authRateLimiter = createRateLimiter({
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  max: env.AUTH_RATE_LIMIT_MAX,
  keyPrefix: 'auth',
});

export interface UserRateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
}

/**
 * Per-user distributed rate limiter backed by Redis when enabled & reachable,
 * falling back cleanly to an in-memory fixed window otherwise.
 */
export function createUserRateLimiter(options: UserRateLimitOptions) {
  const memoryBuckets = new Map<string, RateLimitBucket>();

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const actorKey = req.user?.id ?? req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const matchScope = typeof req.params.id === 'string' ? `:${req.params.id}` : '';
    const key = `${options.keyPrefix}:${actorKey}${matchScope}`;

    const redis = getRedisClient();
    if (redis) {
      try {
        if (redis.status === 'wait') {
          await redis.connect();
        }
        const count = await redis.incr(key);
        if (count === 1) {
          await redis.pexpire(key, options.windowMs);
        }
        const ttlMs = await redis.pttl(key);
        const remaining = Math.max(0, options.max - count);
        res.setHeader('X-RateLimit-Limit', String(options.max));
        res.setHeader('X-RateLimit-Remaining', String(remaining));

        if (count > options.max) {
          const retryAfterSeconds = Math.max(1, Math.ceil((ttlMs > 0 ? ttlMs : options.windowMs) / 1000));
          res.setHeader('Retry-After', String(retryAfterSeconds));
          next(new TooManyRequestsError('Too many messages. Maximum 5 messages per 10 seconds.'));
          return;
        }
        next();
        return;
      } catch {
        // Fall through to in-memory limiter if Redis hiccups transiently
      }
    }

    const now = Date.now();
    const existing = memoryBuckets.get(key);
    if (!existing || existing.resetAt <= now) {
      memoryBuckets.set(key, { count: 1, resetAt: now + options.windowMs });
      res.setHeader('X-RateLimit-Limit', String(options.max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - 1)));
      next();
      return;
    }

    if (existing.count >= options.max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.setHeader('X-RateLimit-Limit', String(options.max));
      res.setHeader('X-RateLimit-Remaining', '0');
      next(new TooManyRequestsError('Too many messages. Maximum 5 messages per 10 seconds.'));
      return;
    }

    existing.count += 1;
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - existing.count)));
    next();
  };
}

export const chatRateLimiter = createUserRateLimiter({
  windowMs: env.CHAT_RATE_LIMIT_WINDOW_MS,
  max: env.CHAT_RATE_LIMIT_MAX,
  keyPrefix: 'chat',
});

export const askRateLimiter = createRateLimiter({
  windowMs: env.ASK_RATE_LIMIT_WINDOW_MS,
  max: env.ASK_RATE_LIMIT_MAX,
  keyPrefix: 'ask',
});
