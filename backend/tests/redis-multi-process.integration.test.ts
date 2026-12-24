import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import bcrypt from 'bcryptjs';
import { Redis } from 'ioredis';
import jwt from 'jsonwebtoken';
import WebSocket from 'ws';
import { afterAll, describe, expect, it } from 'vitest';
import { InningsStatus, MatchStatus, UserRole } from '@prisma/client';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';

const redisUrl = process.env.REDIS_TEST_URL;
const runProcesses = process.env.RUN_BACKEND_PROCESS_TEST === 'true';
const integration = describe.skipIf(!redisUrl || !runProcesses);
const runId = randomUUID();
const matchId = `test-redis-multiprocess-${runId}`;
const adminEmail = `p12-${runId}@krikbuzz.live`;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return reject(new Error('No ephemeral port'));
      const { port } = address;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function waitForServer(url: string, child: ChildProcess, errors: string[]): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Backend exited early: ${errors.join('\n')}`);
    try {
      const response = await fetch(`${url}/api/health`);
      if (response.ok) return;
    } catch {
      // Wait for listen and database readiness.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Backend did not become healthy: ${errors.join('\n')}`);
}

function openSocket(url: string, onMessage?: (raw: WebSocket.RawData) => void): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    if (onMessage) socket.on('message', onMessage);
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

function startBackend(port: number, errors: string[]): ChildProcess {
  const child = spawn(process.execPath, [join(process.cwd(), 'dist', 'server.js')], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      REDIS_URL: redisUrl!,
      ENABLE_DEMO_SIMULATOR: 'false',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr?.on('data', (chunk: Buffer) => { errors.push(chunk.toString()); });
  return child;
}

async function waitForClientCount(events: number[], count: number): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (events.length < count && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(events.length).toBeGreaterThanOrEqual(count);
}

function runSimulatorWorker(workerId: number): Promise<{ ticksExecuted: number; lastError: string | null; nodeEnv: string; hasRedis: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', join(process.cwd(), 'tests', 'simulator-leader-worker.ts')], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'development',
        REDIS_URL: redisUrl!,
        SIMULATOR_TEST_MATCH_ID: matchId,
        SIMULATOR_TEST_WORKER_ID: String(workerId),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let errors = '';
    child.stdout?.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr?.on('data', (chunk: Buffer) => { errors += chunk.toString(); });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code !== 0) return reject(new Error(`Simulator worker ${workerId} failed: ${errors}`));
      const result = output.trim().split(/\r?\n/).at(-1) ?? '';
      resolve(JSON.parse(result) as { ticksExecuted: number; lastError: string | null; nodeEnv: string; hasRedis: boolean });
    });
  });
}

integration('two real backend processes with Redis fan-out', () => {
  const children: ChildProcess[] = [];
  afterAll(async () => {
    for (const child of children) child.kill('SIGTERM');
    await Promise.all(children.map((child) => new Promise<void>((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', () => resolve());
      setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 2_000).unref();
    })));
    await prisma.match.deleteMany({ where: { id: matchId } });
    await prisma.user.deleteMany({ where: { email: adminEmail } });
    await prisma.$disconnect();
  });

  it('delivers persisted, ordered balls to 50 clients split across both processes', async () => {
    const ind = await prisma.team.findUniqueOrThrow({ where: { code: 'IND' }, include: { players: { orderBy: { battingOrder: 'asc' } } } });
    const aus = await prisma.team.findUniqueOrThrow({ where: { code: 'AUS' }, include: { players: { orderBy: { bowlingOrder: 'asc' } } } });
    await prisma.match.deleteMany({ where: { id: matchId } });
    await prisma.user.deleteMany({ where: { email: adminEmail } });
    const admin = await prisma.user.create({ data: {
      email: adminEmail,
      passwordHash: await bcrypt.hash('Phase12LocalOnlyPass123!', 10),
      name: 'Phase 12 Local Admin',
      role: UserRole.ADMIN,
    } });
    const match = await prisma.match.create({ data: {
      id: matchId, title: 'Phase 12 Process Integration', venue: 'Local Test Ground',
      teamAId: ind.id, teamBId: aus.id, status: MatchStatus.LIVE, edition: 1,
      currentInningsNumber: 1, nextSeq: 0, isDemo: false, simEnabled: false,
      startedAt: new Date(),
    } });
    const innings = await prisma.innings.create({ data: {
      matchId: match.id, edition: 1, inningsNumber: 1, battingTeamId: ind.id,
      bowlingTeamId: aus.id, status: InningsStatus.ACTIVE,
      currentStrikerId: ind.players[0]!.id, currentNonStrikerId: ind.players[1]!.id,
      currentBowlerId: aus.players.find((player) => player.bowlingOrder === 1)!.id,
    } });
    await prisma.battingStats.createMany({ data: ind.players.filter((player) => player.battingOrder < 99).map((player, index) => ({
      matchId, inningsId: innings.id, playerId: player.id, battingOrder: index + 1,
    })) });
    await prisma.bowlingStats.create({ data: {
      matchId, inningsId: innings.id, playerId: aus.players.find((player) => player.bowlingOrder === 1)!.id,
    } });

    const ports = await Promise.all([freePort(), freePort()]);
    const errorLogs = ['', ''];
    const urls = ports.map((port) => `http://127.0.0.1:${port}`);
    for (let index = 0; index < ports.length; index += 1) {
      const child = startBackend(ports[index]!, errorLogs);
      children.push(child);
    }
    await Promise.all(children.map((child, index) => waitForServer(urls[index]!, child, errorLogs)));

    const clients = await Promise.all(Array.from({ length: 50 }, (_, index) => {
      const serverIndex = index < 25 ? 0 : 1;
      return openSocket(`${urls[serverIndex]!.replace('http:', 'ws:')}/ws?matchId=${matchId}&since=0`);
    }));
    const received = clients.map(() => [] as number[]);
    clients.forEach((socket, index) => socket.on('message', (raw) => {
      const event = JSON.parse(raw.toString()) as { type: string; seq?: number };
      if (event.type === 'ball' && typeof event.seq === 'number') received[index]!.push(event.seq);
    }));
    await new Promise((resolve) => setTimeout(resolve, 100));

    const token = jwt.sign({ sub: admin.id, email: admin.email, role: admin.role, name: admin.name }, env.JWT_SECRET, { expiresIn: '5m' });
    const sendTimes: number[] = [];
    let disconnectRecoveryMs = 0;
    for (let seq = 1; seq <= 10; seq += 1) {
      const startedAt = Date.now();
      const response = await fetch(`${urls[0]}/api/matches/${matchId}/simulate`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ batterRuns: seq % 7, extraType: 'NONE', extraRuns: 0 }),
      });
      expect(response.status).toBe(201);
      const event = await response.json() as { seq: number };
      expect(event.seq).toBe(seq);
      await Promise.all(received.map((events) => new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 1_000;
        const check = () => {
          if (events.length >= seq) return resolve();
          if (Date.now() >= deadline) return reject(new Error(`Client received ${events.length}/${seq} persisted balls`));
          setTimeout(check, 5);
        };
        check();
      })));
      const fanoutMs = Date.now() - startedAt;
      if (seq === 6) disconnectRecoveryMs = fanoutMs;
      else sendTimes.push(fanoutMs);
      if (seq === 5) {
        const redisControl = new Redis(redisUrl!, { maxRetriesPerRequest: 1 });
        try {
          const disconnectedSubscribers = await redisControl.client('kill', 'type', 'pubsub');
          expect(Number(disconnectedSubscribers)).toBeGreaterThanOrEqual(2);
        } finally {
          await redisControl.quit();
        }
      }
    }

    for (const events of received) expect(events).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    // Restart backend 2 and replay the persisted history from PostgreSQL.
    for (const socket of clients.slice(25)) socket.close();
    const oldBackend = children[1]!;
    oldBackend.kill('SIGTERM');
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Backend did not stop cleanly')), 5_000);
      oldBackend.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    const replacement = startBackend(ports[1]!, errorLogs);
    children.push(replacement);
    await waitForServer(urls[1]!, replacement, errorLogs);
    const replayEvents = Array.from({ length: 25 }, () => [] as number[]);
    const replayClients = await Promise.all(replayEvents.map((_, index) =>
      openSocket(`${urls[1]!.replace('http:', 'ws:')}/ws?matchId=${matchId}&since=0`, (raw) => {
        const event = JSON.parse(raw.toString()) as { type: string; seq?: number };
        if (event.type === 'ball' && typeof event.seq === 'number') replayEvents[index]!.push(event.seq);
      }),
    ));
    await Promise.all(replayEvents.map((events) => waitForClientCount(events, 10)));
    for (const events of replayEvents) expect(events).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const lastResponse = await fetch(`${urls[0]}/api/matches/${matchId}/simulate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ batterRuns: 1, extraType: 'NONE', extraRuns: 0 }),
    });
    expect(lastResponse.status).toBe(201);
    expect((await lastResponse.json() as { seq: number }).seq).toBe(11);
    await Promise.all([
      ...received.slice(0, 25).map((events) => waitForClientCount(events, 11)),
      ...replayEvents.map((events) => waitForClientCount(events, 11)),
    ]);
    for (const events of [...received.slice(0, 25), ...replayEvents]) {
      expect(events).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    }

    const workerResults = await Promise.all([runSimulatorWorker(1), runSimulatorWorker(2)]);
    console.log('[Simulator leader worker diagnostics]', workerResults);
    expect(workerResults.map((result) => result.lastError)).toEqual([null, null]);
    expect(workerResults.reduce((sum, result) => sum + result.ticksExecuted, 0)).toBe(1);
    const finalMatch = await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { nextSeq: true } });
    expect(finalMatch.nextSeq).toBe(12);
    console.log('[Simulator leader benchmark] concurrent process ticks=1, persisted balls=1');
    const orderedLatency = [...sendTimes].sort((a, b) => a - b);
    const p95 = orderedLatency[Math.ceil(0.95 * orderedLatency.length) - 1] ?? 0;
    const average = orderedLatency.reduce((sum, latency) => sum + latency, 0) / orderedLatency.length;
    console.log(
      `[Two-backend 50-client benchmark] samples=500 ` +
      `avg-request-to-fanout=${average.toFixed(2)}ms p95=${p95}ms max=${orderedLatency.at(-1) ?? 0}ms ` +
      `pubsub-disconnect-recovery=${disconnectRecoveryMs}ms`,
    );
    expect(disconnectRecoveryMs).toBeLessThan(1_000);
    for (const socket of clients) socket.close();
    for (const socket of replayClients) socket.close();
  }, 30_000);
});
