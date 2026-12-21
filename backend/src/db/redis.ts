import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

let redisClient: Redis | null = null;
let initialized = false;

export function getRedisClient(): Redis | null {
  if (initialized) {
    return redisClient;
  }
  initialized = true;

  if (!env.REDIS_URL || env.NODE_ENV === 'test') {
    return null;
  }

  try {
    const client = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: 2,
      lazyConnect: true,
      enableOfflineQueue: false,
    });

    client.on('error', (err: Error) => {
      logger.warn('redis_error', { error: err.message });
    });

    redisClient = client;
    return client;
  } catch (err) {
    logger.warn('redis_init_failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export async function disconnectRedis(): Promise<void> {
  if (!redisClient) {
    return;
  }
  const client = redisClient;
  redisClient = null;
  initialized = false;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}
