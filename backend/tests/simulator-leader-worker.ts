import 'dotenv/config';
import { prisma } from '../src/db/prisma.js';
import { env } from '../src/config/env.js';
import { disconnectRedis } from '../src/db/redis.js';
import { DemoSimulator } from '../src/modules/simulator/simulator.service.js';

const matchId = process.env.SIMULATOR_TEST_MATCH_ID;
if (!matchId) throw new Error('SIMULATOR_TEST_MATCH_ID is required');

const simulator = new DemoSimulator({ matchId, intervalMs: 2500 });
simulator.start();
await simulator.tick();
const { ticksExecuted, lastError } = simulator.getStatus();
const match = await prisma.match.findUnique({ where: { id: matchId }, select: { status: true } });
await new Promise((resolve) => setTimeout(resolve, 1000));
simulator.stop();
await Promise.all([prisma.$disconnect(), disconnectRedis()]);
process.stdout.write(`${JSON.stringify({ ticksExecuted, lastError, nodeEnv: env.NODE_ENV, hasRedis: Boolean(env.REDIS_URL), matchStatus: match?.status, isLeader: (simulator as unknown as { isLeader: boolean }).isLeader })}\n`);
