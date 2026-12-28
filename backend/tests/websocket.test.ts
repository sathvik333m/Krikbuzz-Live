import http from 'node:http';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { describe, it, expect, afterEach } from 'vitest';
import { matchEventBus } from '../src/modules/realtime/event-bus.js';
import type { BallEventPayload } from '../src/modules/realtime/event-bus.js';
import { MatchWebSocketHub, WS_CLOSE_CODES } from '../src/modules/realtime/ws-hub.js';
import type { WsOutgoingBall } from '../src/modules/realtime/ws-hub.js';

function makeBall(matchId: string, seq: number): BallEventPayload {
  return {
    type: 'ball',
    matchId,
    edition: 1,
    seq,
    inningsNumber: 1,
    overNumber: Math.floor((seq - 1) / 6),
    ballInOver: ((seq - 1) % 6) + 1,
    overDisplay: `${Math.floor(seq / 6)}.${seq % 6}`,
    isLegal: true,
    batter: { id: 'p1', name: 'V. Kohli' },
    bowler: { id: 'p2', name: 'M. Starc' },
    batterRuns: 1,
    extraType: 'NONE',
    extraRuns: 0,
    totalRuns: 1,
    isWicket: false,
    dismissalType: 'NONE',
    score: {
      runs: seq,
      wickets: 0,
      legalBalls: seq,
      overs: `${Math.floor(seq / 6)}.${seq % 6}`,
      crr: 6,
      rrr: null,
    },
    createdAt: new Date().toISOString(),
  };
}

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once('close', (code, reason) => {
      resolve({ code, reason: reason.toString() });
    });
  });
}

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
}

function waitForCount<T>(arr: T[], count: number, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (arr.length >= count) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for ${count} messages (received ${arr.length})`));
      }
    }, 10);
  });
}

interface TestHarness {
  server: http.Server;
  hub: MatchWebSocketHub;
  port: number;
  url: (query: string) => string;
  close: () => Promise<void>;
}

async function createTestHub(
  options: ConstructorParameters<typeof MatchWebSocketHub>[1] = {},
): Promise<TestHarness> {
  const server = http.createServer();
  const hub = new MatchWebSocketHub(server, {
    heartbeatIntervalMs: 60_000,
    ...options,
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const port = (server.address() as AddressInfo).port;
  return {
    server,
    hub,
    port,
    url: (query: string) => `ws://127.0.0.1:${port}/ws${query}`,
    close: async () => {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe('MatchWebSocketHub (native ws)', () => {
  const harnesses: TestHarness[] = [];

  afterEach(async () => {
    while (harnesses.length > 0) {
      await harnesses.pop()!.close();
    }
  });

  it('rejects invalid connection parameters and unknown match IDs', async () => {
    const harness = await createTestHub({
      checkMatchExists: async (id) => id === 'demo',
      fetchBallsSince: async () => [],
    });
    harnesses.push(harness);

    const missingMatch = new WebSocket(harness.url(''));
    expect((await waitForClose(missingMatch)).code).toBe(WS_CLOSE_CODES.INVALID_PARAMS);

    const badSince = new WebSocket(harness.url('?matchId=demo&since=-3'));
    expect((await waitForClose(badSince)).code).toBe(WS_CLOSE_CODES.INVALID_PARAMS);

    const alphaSince = new WebSocket(harness.url('?matchId=demo&since=abc'));
    expect((await waitForClose(alphaSince)).code).toBe(WS_CLOSE_CODES.INVALID_PARAMS);

    const unknownMatch = new WebSocket(harness.url('?matchId=does-not-exist&since=0'));
    expect((await waitForClose(unknownMatch)).code).toBe(WS_CLOSE_CODES.MATCH_NOT_FOUND);
  });

  it('allows configured browser origins and rejects unconfigured WebSocket origins', async () => {
    const harness = await createTestHub({
      allowedOrigins: ['https://krikbuzz.example'],
      checkMatchExists: async () => true,
      fetchBallsSince: async () => [],
    });
    harnesses.push(harness);

    const allowed = new WebSocket(harness.url('?matchId=demo&since=0'), {
      headers: { Origin: 'https://krikbuzz.example' },
    });
    await waitForOpen(allowed);
    allowed.close();

    const blocked = new WebSocket(harness.url('?matchId=demo&since=0'), {
      headers: { Origin: 'https://untrusted.example' },
    });
    const status = await new Promise<number>((resolve, reject) => {
      blocked.once('unexpected-response', (_request, response) => resolve(response.statusCode));
      blocked.once('error', reject);
    });
    expect(status).toBe(403);
  });

  it('broadcasts ordered events strictly to matching rooms with multiple clients', async () => {
    const harness = await createTestHub({
      checkMatchExists: async () => true,
      fetchBallsSince: async () => [],
    });
    harnesses.push(harness);

    const cDemo1 = new WebSocket(harness.url('?matchId=demo&since=0'));
    const cDemo2 = new WebSocket(harness.url('?matchId=demo&since=0'));
    const cOther = new WebSocket(harness.url('?matchId=other&since=0'));

    const demo1Balls: WsOutgoingBall[] = [];
    const demo2Balls: WsOutgoingBall[] = [];
    const otherBalls: WsOutgoingBall[] = [];

    cDemo1.on('message', (data) => demo1Balls.push(JSON.parse(data.toString()) as WsOutgoingBall));
    cDemo2.on('message', (data) => demo2Balls.push(JSON.parse(data.toString()) as WsOutgoingBall));
    cOther.on('message', (data) => otherBalls.push(JSON.parse(data.toString()) as WsOutgoingBall));

    await Promise.all([waitForOpen(cDemo1), waitForOpen(cDemo2), waitForOpen(cOther)]);
    await new Promise((r) => setTimeout(r, 40));

    matchEventBus.publish(makeBall('demo', 1));
    matchEventBus.publish(makeBall('demo', 2));
    matchEventBus.publish(makeBall('other', 1));

    await Promise.all([
      waitForCount(demo1Balls, 2),
      waitForCount(demo2Balls, 2),
      waitForCount(otherBalls, 1),
    ]);

    expect(demo1Balls.map((b) => b.seq)).toEqual([1, 2]);
    expect(demo2Balls.map((b) => b.seq)).toEqual([1, 2]);
    expect(otherBalls.map((b) => b.seq)).toEqual([1]);
    expect(demo1Balls.every((b) => b.type === 'ball')).toBe(true);

    cDemo1.close();
    cDemo2.close();
    cOther.close();
  });

  it('coalesces same-match existence checks and deduplicates catch-up while multiple clients replay', async () => {
    let releaseReplay!: () => void;
    const replayGate = new Promise<BallEventPayload[]>((resolve) => {
      releaseReplay = () => resolve([]);
    });
    let existenceChecks = 0;
    let replayCalls = 0;
    const harness = await createTestHub({
      catchupIntervalMs: 10,
      maxBufferSize: 1,
      checkMatchExists: async () => {
        existenceChecks += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return true;
      },
      fetchBallsSince: async () => {
        replayCalls += 1;
        if (replayCalls <= 2) return replayGate;
        return [makeBall('demo', 1)];
      },
    });
    harnesses.push(harness);

    const clients = [
      new WebSocket(harness.url('?matchId=demo&since=0')),
      new WebSocket(harness.url('?matchId=demo&since=0')),
    ];
    const received = clients.map(() => [] as WsOutgoingBall[]);
    clients.forEach((client, index) => client.on('message', (data) => {
      received[index]!.push(JSON.parse(data.toString()) as WsOutgoingBall);
    }));
    await Promise.all(clients.map(waitForOpen));
    await new Promise((resolve) => setTimeout(resolve, 75));
    releaseReplay();
    await Promise.all(received.map((events) => waitForCount(events, 1)));
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(existenceChecks).toBe(1);
    expect(received.map((events) => events.map((event) => event.seq))).toEqual([[1], [1]]);
    expect(harness.hub.getRoomClientCount('demo')).toBe(2);
    clients.forEach((client) => client.close());
  });

  it('delivers approved chat events over the subscribed match WebSocket', async () => {
    const harness = await createTestHub({
      checkMatchExists: async () => true,
      fetchBallsSince: async () => [],
    });
    harnesses.push(harness);

    const ws = new WebSocket(harness.url('?matchId=demo&since=0'));
    const received: unknown[] = [];
    ws.on('message', (data) => received.push(JSON.parse(data.toString()) as unknown));
    await waitForOpen(ws);
    await new Promise((resolve) => setTimeout(resolve, 30));

    matchEventBus.publish({
      type: 'chat_message',
      matchId: 'demo',
      message: {
        id: 'chat-ws-test',
        matchId: 'demo',
        userId: 'fan-1',
        userName: 'Fan One',
        text: 'Great over!',
        createdAt: new Date().toISOString(),
      },
    });

    await waitForCount(received, 1);
    expect(received[0]).toMatchObject({
      type: 'chat_message',
      matchId: 'demo',
      message: { id: 'chat-ws-test', text: 'Great over!' },
    });
    ws.close();
  });

  it('handles reconnect replay (10 -> 15 + live 16, 17) and eliminates replay/live race conditions & duplicates', async () => {
    let releaseHistory!: (balls: BallEventPayload[]) => void;
    const historyPromise = new Promise<BallEventPayload[]>((resolve) => {
      releaseHistory = resolve;
    });

    const harness = await createTestHub({
      checkMatchExists: async () => true,
      fetchBallsSince: async (_matchId, since) => {
        if (since === 10) {
          return historyPromise;
        }
        return [];
      },
    });
    harnesses.push(harness);

    const ws = new WebSocket(harness.url('?matchId=demo&since=10'));
    const received: WsOutgoingBall[] = [];
    ws.on('message', (data) => received.push(JSON.parse(data.toString()) as WsOutgoingBall));

    await waitForOpen(ws);
    await new Promise((r) => setTimeout(r, 30));

    // Simulate live balls arriving WHILE historical DB query is still in flight!
    // Notice seq 14 & 15 intentionally overlap with the history response below.
    matchEventBus.publish(makeBall('demo', 14));
    matchEventBus.publish(makeBall('demo', 15));
    matchEventBus.publish(makeBall('demo', 16));

    // Now resolve the DB query returning [11, 12, 13, 14, 15]
    releaseHistory([
      makeBall('demo', 11),
      makeBall('demo', 12),
      makeBall('demo', 13),
      makeBall('demo', 14),
      makeBall('demo', 15),
    ]);

    await waitForCount(received, 6);

    // Emit duplicate 15 (must be dropped) and new live 17
    matchEventBus.publish(makeBall('demo', 15));
    matchEventBus.publish(makeBall('demo', 17));
    await waitForCount(received, 7);

    expect(received.map((b) => b.seq)).toEqual([11, 12, 13, 14, 15, 16, 17]);
    expect(received.slice(0, 5).every((b) => b.replay === true)).toBe(true);
    expect(received.slice(5).every((b) => b.replay === false)).toBe(true);

    ws.close();
  });

  it('evicts slow clients when replay buffer limit is exceeded', async () => {
    let releaseHistory!: () => void;
    const historyGate = new Promise<BallEventPayload[]>((resolve) => {
      releaseHistory = () => resolve([]);
    });

    const harness = await createTestHub({
      maxBufferSize: 3,
      checkMatchExists: async () => true,
      fetchBallsSince: async () => historyGate,
    });
    harnesses.push(harness);

    const ws = new WebSocket(harness.url('?matchId=demo&since=0'));
    await waitForOpen(ws);
    await new Promise((r) => setTimeout(r, 25));

    const closePromise = waitForClose(ws);

    // Overflow buffer of size 3
    for (let seq = 1; seq <= 5; seq += 1) {
      matchEventBus.publish(makeBall('demo', seq));
    }

    const closeInfo = await closePromise;
    expect(closeInfo.code).toBe(WS_CLOSE_CODES.SLOW_CONSUMER);
    releaseHistory();
  });

  it('handles 60 concurrent clients with strict ordering and sub-second latency', async () => {
    const CLIENT_COUNT = 60;
    const harness = await createTestHub({
      checkMatchExists: async () => true,
      fetchBallsSince: async () => [],
    });
    harnesses.push(harness);

    const sockets: WebSocket[] = [];
    const receivedByClient: number[][] = Array.from({ length: CLIENT_COUNT }, () => []);
    const latenciesMs: number[] = [];

    for (let i = 0; i < CLIENT_COUNT; i += 1) {
      const ws = new WebSocket(harness.url('?matchId=demo&since=0'));
      sockets.push(ws);
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as WsOutgoingBall & { sentAt?: number };
        receivedByClient[i]!.push(msg.seq);
        if (typeof msg.sentAt === 'number') {
          latenciesMs.push(Date.now() - msg.sentAt);
        }
      });
    }

    await Promise.all(sockets.map(waitForOpen));
    await new Promise((r) => setTimeout(r, 60));
    expect(harness.hub.getRoomClientCount('demo')).toBe(CLIENT_COUNT);

    // Publish 5 balls with embedded sentAt timestamp for latency measurement
    for (let seq = 1; seq <= 5; seq += 1) {
      const event = { ...makeBall('demo', seq), sentAt: Date.now() } as BallEventPayload;
      matchEventBus.publish(event);
    }

    await Promise.all(receivedByClient.map((list) => waitForCount(list, 5)));

    for (const list of receivedByClient) {
      expect(list).toEqual([1, 2, 3, 4, 5]);
    }

    latenciesMs.sort((a, b) => a - b);
    const maxLatency = latenciesMs[latenciesMs.length - 1] ?? 0;
    const p95Latency = latenciesMs[Math.floor(latenciesMs.length * 0.95)] ?? 0;
    const avgLatency = latenciesMs.reduce((s, v) => s + v, 0) / Math.max(1, latenciesMs.length);

    console.info(
      `[WS 60-client benchmark] samples=${latenciesMs.length} avg=${avgLatency.toFixed(2)}ms p95=${p95Latency.toFixed(2)}ms max=${maxLatency.toFixed(2)}ms`,
    );

    expect(maxLatency).toBeLessThan(1000);

    for (const ws of sockets) {
      ws.close();
    }
  });
});
