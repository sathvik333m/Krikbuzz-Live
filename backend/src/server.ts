import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { prisma } from './db/prisma.js';
import { disconnectRedis } from './db/redis.js';
import { demoSimulator } from './modules/simulator/simulator.service.js';
import { MatchWebSocketHub } from './modules/realtime/ws-hub.js';
import { RedisEventBridge } from './modules/realtime/redis-event-bridge.js';

const app = createApp();
const server = http.createServer(app);
const wsHub = new MatchWebSocketHub(server);
const redisEventBridge = env.REDIS_URL ? new RedisEventBridge() : null;
if (redisEventBridge) void redisEventBridge.start();

server.listen(env.PORT, '0.0.0.0', () => {
  logger.info('server_started', {
    port: env.PORT,
    env: env.NODE_ENV,
    wsPath: '/ws',
  });

  const shouldStartSimulator = env.ENABLE_DEMO_SIMULATOR ?? env.NODE_ENV !== 'test';
  if (shouldStartSimulator) {
    demoSimulator.start();
  }
});

let isShuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  logger.info('shutdown_initiated', { signal });
  demoSimulator.stop();

  const forceExitTimer = setTimeout(() => {
    logger.error('shutdown_timeout_forced_exit');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  void wsHub.close().finally(() => {
    server.close((err) => {
      clearTimeout(forceExitTimer);
      void Promise.allSettled([redisEventBridge?.close(), prisma.$disconnect(), disconnectRedis()]).finally(() => {
        if (err) {
          logger.error('shutdown_error', { error: err.message });
          process.exit(1);
        }
        logger.info('shutdown_complete');
        process.exit(0);
      });
    });
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('unhandledRejection', (reason) => {
  logger.error('unhandled_rejection', {
    reason: reason instanceof Error ? reason.message : String(reason),
  });
});
process.on('uncaughtException', (err) => {
  logger.error('uncaught_exception', { error: err.message });
  process.exit(1);
});
