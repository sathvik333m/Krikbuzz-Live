import http from 'node:http';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { MatchEventBus } from '../src/modules/realtime/event-bus.js';
import type { BallEventPayload } from '../src/modules/realtime/event-bus.js';
import { RedisEventBridge } from '../src/modules/realtime/redis-event-bridge.js';
import { MatchWebSocketHub } from '../src/modules/realtime/ws-hub.js';

const redisUrl = process.env.REDIS_TEST_URL;
const integration = describe.skipIf(!redisUrl);

function ball(seq: number): BallEventPayload {
  return {
    type: 'ball', matchId: 'demo', edition: 1, seq, inningsNumber: 1,
    overNumber: Math.floor((seq - 1) / 6), ballInOver: ((seq - 1) % 6) + 1,
    overDisplay: `${Math.floor((seq - 1) / 6)}.${((seq - 1) % 6) + 1}`,
    isLegal: true, batter: { id: 'batter', name: 'Batter' }, bowler: { id: 'bowler', name: 'Bowler' },
    batterRuns: 1, extraType: 'NONE', extraRuns: 0, totalRuns: 1, isWicket: false,
    dismissalType: 'NONE', score: { runs: seq, wickets: 0, legalBalls: seq, overs: '0.1', crr: 6, rrr: null },
    createdAt: new Date().toISOString(),
  };
}

function waitForCount(values: number[], count: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (values.length >= count) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > 1000) {
        clearInterval(timer);
        reject(new Error(`Timed out at ${values.length}/${count} events`));
      }
    }, 5);
  });
}

integration('RedisEventBridge across independent backend hubs', () => {
  const cleanup: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanup.length) await cleanup.pop()!();
  });

  it('fans out ordered balls to 50 clients split across two hubs in under one second', async () => {
    const buses = [new MatchEventBus(), new MatchEventBus()];
    const bridges = buses.map((bus) => new RedisEventBridge(bus, redisUrl));
    await Promise.all(bridges.map((bridge) => bridge.start()));
    cleanup.push(...bridges.map((bridge) => () => bridge.close()));

    const servers = buses.map((bus) => {
      const server = http.createServer();
      const hub = new MatchWebSocketHub(server, {
        eventBus: bus,
        heartbeatIntervalMs: 60_000,
        checkMatchExists: async () => true,
        fetchBallsSince: async () => [],
      });
      return { server, hub };
    });
    await Promise.all(servers.map(({ server }) => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))));
    cleanup.push(...servers.map(({ server, hub }) => async () => {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }));

    const received = Array.from({ length: 50 }, () => [] as number[]);
    const latencies: number[] = [];
    const sockets = received.map((list, index) => {
      const serverIndex = index < 25 ? 0 : 1;
      const port = (servers[serverIndex]!.server.address() as AddressInfo).port;
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
      socket.on('message', (raw) => {
        const message = JSON.parse(raw.toString()) as { seq: number; sentAt?: number };
        list.push(message.seq);
        if (message.sentAt) latencies.push(Date.now() - message.sentAt);
      });
      return socket;
    });
    await Promise.all(sockets.map((socket) => new Promise<void>((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    })));
    await new Promise((resolve) => setTimeout(resolve, 75));

    for (let seq = 1; seq <= 10; seq += 1) {
      buses[(seq - 1) % 2]!.publish({ ...ball(seq), sentAt: Date.now() } as BallEventPayload);
      await Promise.all(received.map((list) => waitForCount(list, seq)));
    }

    for (const sequence of received) expect(sequence).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const orderedLatencies = [...latencies].sort((a, b) => a - b);
    const percentile = (value: number): number => orderedLatencies[Math.ceil(value * orderedLatencies.length) - 1] ?? 0;
    console.log(
      `[Redis 50-client benchmark] samples=${orderedLatencies.length} ` +
      `avg=${(orderedLatencies.reduce((sum, latency) => sum + latency, 0) / orderedLatencies.length).toFixed(2)}ms ` +
      `p95=${percentile(0.95)}ms max=${orderedLatencies.at(-1) ?? 0}ms`,
    );
    expect(Math.max(...latencies)).toBeLessThan(1000);
    for (const socket of sockets) socket.close();
  }, 20_000);
});
