import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { URL } from 'node:url';
import WebSocket, { WebSocketServer } from 'ws';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { logger } from '../../config/logger.js';
import { getMatchBallReplayBatch } from '../matches/matches.service.js';
import { matchEventBus } from './event-bus.js';
import type { BallEventPayload, MatchDomainEvent, MatchEventBus } from './event-bus.js';

export const WS_CLOSE_CODES = {
  INVALID_PARAMS: 4000,
  MATCH_NOT_FOUND: 4004,
  SLOW_CONSUMER: 4008,
  SERVER_SHUTDOWN: 1001,
} as const;

export type WsOutgoingBall = BallEventPayload & { replay: boolean };

interface ClientSession {
  ws: WebSocket;
  matchId: string;
  state: 'BUFFERING' | 'LIVE' | 'CLOSED';
  lastSentSeq: number;
  liveBuffer: MatchDomainEvent[];
  isAlive: boolean;
}

export interface MatchWebSocketHubOptions {
  path?: string;
  allowedOrigins?: string[];
  heartbeatIntervalMs?: number;
  catchupIntervalMs?: number;
  maxBufferSize?: number;
  maxBufferedAmountBytes?: number;
  replayBatchSize?: number;
  eventBus?: MatchEventBus;
  /** Injectable for deterministic race-condition testing. */
  fetchBallsSince?: (matchId: string, since: number) => Promise<BallEventPayload[]>;
  /** Injectable for deterministic testing. */
  checkMatchExists?: (matchId: string) => Promise<boolean>;
}

const DEFAULT_HEARTBEAT_MS = 25_000;
const DEFAULT_MAX_BUFFER_SIZE = 256;
const DEFAULT_MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MB
const DEFAULT_REPLAY_BATCH_SIZE = 200;

function parseConnectionParams(req: IncomingMessage): { matchId: string; since: number } | null {
  try {
    const url = new URL(req.url ?? '', 'http://localhost');
    const matchId = url.searchParams.get('matchId')?.trim() ?? '';
    if (!matchId || matchId.length > 100) {
      return null;
    }

    const sinceRaw = url.searchParams.get('since');
    let since = 0;
    if (sinceRaw !== null && sinceRaw !== '') {
      if (!/^\d+$/.test(sinceRaw)) {
        return null;
      }
      since = Number.parseInt(sinceRaw, 10);
      if (!Number.isSafeInteger(since) || since < 0) {
        return null;
      }
    }

    return { matchId, since };
  } catch {
    return null;
  }
}

export class MatchWebSocketHub {
  private readonly wss: WebSocketServer;
  private readonly heartbeatIntervalMs: number;
  private readonly catchupIntervalMs: number;
  private readonly maxBufferSize: number;
  private readonly maxBufferedAmountBytes: number;
  private readonly replayBatchSize: number;
  private readonly allowedOrigins: Set<string>;
  private readonly fetchBallsSince: (matchId: string, since: number) => Promise<BallEventPayload[]>;
  private readonly checkMatchExists: (matchId: string) => Promise<boolean>;
  private readonly eventBus: MatchEventBus;

  private readonly rooms = new Map<string, Set<ClientSession>>();
  private readonly roomUnsubscribers = new Map<string, () => void>();
  private readonly catchupInFlight = new Set<string>();
  private readonly matchExistsCache = new Map<string, { expiresAt: number; pending: Promise<boolean> }>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private catchupTimer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(server: HttpServer, options: MatchWebSocketHubOptions = {}) {
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_MS;
    this.catchupIntervalMs = options.catchupIntervalMs ?? 500;
    this.maxBufferSize = options.maxBufferSize ?? DEFAULT_MAX_BUFFER_SIZE;
    this.maxBufferedAmountBytes = options.maxBufferedAmountBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
    this.replayBatchSize = options.replayBatchSize ?? DEFAULT_REPLAY_BATCH_SIZE;
    this.allowedOrigins = new Set(options.allowedOrigins ?? env.corsOrigins);
    this.eventBus = options.eventBus ?? matchEventBus;

    this.fetchBallsSince =
      options.fetchBallsSince ??
      ((matchId, since) => getMatchBallReplayBatch(matchId, since, this.replayBatchSize));

    this.checkMatchExists =
      options.checkMatchExists ??
      (async (matchId) => {
        const match = await prisma.match.findUnique({
          where: { id: matchId },
          select: { id: true },
        });
        return match !== null;
      });

    this.wss = new WebSocketServer({
      server,
      path: options.path ?? '/ws',
      maxPayload: 64 * 1024,
      verifyClient: ({ origin }, callback) => {
        // Native clients and k6 omit Origin; browser origins must match CORS_ORIGIN.
        if (!origin || this.allowedOrigins.has(origin)) {
          callback(true);
          return;
        }
        callback(false, 403, 'Origin not allowed');
      },
    });

    this.wss.on('connection', (ws, req) => {
      void this.handleConnection(ws, req);
    });

    this.wss.on('error', (err) => {
      logger.error('ws_server_error', { error: err.message });
    });

    this.startHeartbeat();
    this.startCatchup();
  }

  public getRoomClientCount(matchId: string): number {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  public getTotalClientCount(): number {
    let total = 0;
    for (const room of this.rooms.values()) {
      total += room.size;
    }
    return total;
  }

  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        for (const session of room) {
          if (!session.isAlive) {
            logger.debug('ws_client_heartbeat_timeout', { matchId: session.matchId });
            this.removeSession(session);
            session.ws.terminate();
            continue;
          }
          session.isAlive = false;
          if (session.ws.readyState === WebSocket.OPEN) {
            session.ws.ping();
          }
        }
      }
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref();
  }

  /** PostgreSQL catch-up is the safety net for Redis Pub/Sub disconnects and reordered events. */
  private startCatchup(): void {
    this.catchupTimer = setInterval(() => {
      for (const [matchId, room] of this.rooms) {
        if (this.catchupInFlight.has(matchId)) continue;
        const active = [...room].filter((session) => session.state !== 'CLOSED');
        if (active.length === 0) continue;
        const cursor = Math.min(...active.map((session) => session.lastSentSeq));
        this.catchupInFlight.add(matchId);
        void this.fetchBallsSince(matchId, cursor).then((balls) => {
          for (const ball of [...balls].sort((a, b) => a.seq - b.seq)) {
            this.broadcastToRoom(matchId, ball);
          }
        }).catch((error: unknown) => {
          logger.warn('ws_postgres_catchup_failed', {
            matchId,
            error: error instanceof Error ? error.message : String(error),
          });
        }).finally(() => {
          this.catchupInFlight.delete(matchId);
        });
      }
    }, this.catchupIntervalMs);
    this.catchupTimer.unref();
  }

  private ensureRoomSubscription(matchId: string): void {
    if (this.roomUnsubscribers.has(matchId)) {
      return;
    }

    const unsubscribe = this.eventBus.subscribeMatch(matchId, (event) => {
      this.broadcastToRoom(matchId, event);
    });
    this.roomUnsubscribers.set(matchId, unsubscribe);
  }

  private addSession(session: ClientSession): void {
    let room = this.rooms.get(session.matchId);
    if (!room) {
      room = new Set<ClientSession>();
      this.rooms.set(session.matchId, room);
    }
    room.add(session);
    this.ensureRoomSubscription(session.matchId);
  }

  private removeSession(session: ClientSession): void {
    if (session.state === 'CLOSED') {
      return;
    }
    session.state = 'CLOSED';
    session.liveBuffer.length = 0;

    const room = this.rooms.get(session.matchId);
    if (!room) {
      return;
    }
    room.delete(session);

    if (room.size === 0) {
      this.rooms.delete(session.matchId);
      const unsubscribe = this.roomUnsubscribers.get(session.matchId);
      if (unsubscribe) {
        unsubscribe();
        this.roomUnsubscribers.delete(session.matchId);
      }
    }
  }

  private safeClose(ws: WebSocket, code: number, reason: string): void {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close(code, reason);
    }
  }

  private sendEvent(session: ClientSession, event: MatchDomainEvent, replay = false): boolean {
    if (session.state === 'CLOSED' || session.ws.readyState !== WebSocket.OPEN) {
      return false;
    }

    // Slow-client protection
    if (session.ws.bufferedAmount > this.maxBufferedAmountBytes) {
      logger.warn('ws_slow_client_evicted', {
        matchId: session.matchId,
        bufferedAmount: session.ws.bufferedAmount,
      });
      this.safeClose(session.ws, WS_CLOSE_CODES.SLOW_CONSUMER, 'Slow consumer; reconnect with since');
      this.removeSession(session);
      return false;
    }

    if (event.type === 'ball') {
      // Strictly increasing, duplicate-free delivery per client
      if (event.seq <= session.lastSentSeq) {
        return true;
      }
      const payload: WsOutgoingBall = { ...event, replay };
      try {
        session.ws.send(JSON.stringify(payload));
        session.lastSentSeq = event.seq;
      } catch (err) {
        logger.debug('ws_send_failed', {
          matchId: session.matchId,
          error: err instanceof Error ? err.message : String(err),
        });
        this.removeSession(session);
        return false;
      }
      return true;
    }

    try {
      session.ws.send(JSON.stringify(event));
    } catch (err) {
      logger.debug('ws_send_failed', {
        matchId: session.matchId,
        error: err instanceof Error ? err.message : String(err),
      });
      this.removeSession(session);
      return false;
    }
    return true;
  }

  private broadcastToRoom(matchId: string, event: MatchDomainEvent): void {
    const room = this.rooms.get(matchId);
    if (!room) {
      return;
    }

    for (const session of room) {
      if (session.state === 'CLOSED') {
        continue;
      }

      if (session.state === 'LIVE' && event.type === 'ball' && event.seq > session.lastSentSeq + 1) {
        session.state = 'BUFFERING';
        session.liveBuffer.push(event);
        void this.recoverLiveSession(session);
        continue;
      }

      if (session.state === 'BUFFERING') {
        if (event.type === 'ball' && (
          event.seq <= session.lastSentSeq ||
          session.liveBuffer.some((queued) => queued.type === 'ball' && queued.seq === event.seq)
        )) continue;
        if (session.liveBuffer.length >= this.maxBufferSize) {
          logger.warn('ws_buffer_overflow_evicted', {
            matchId: session.matchId,
            bufferSize: session.liveBuffer.length,
          });
          this.safeClose(
            session.ws,
            WS_CLOSE_CODES.SLOW_CONSUMER,
            'Replay buffer overflow; reconnect with since',
          );
          this.removeSession(session);
          continue;
        }
        session.liveBuffer.push(event);
        continue;
      }

      this.sendEvent(session, event, false);
    }
  }

  private async matchExists(matchId: string): Promise<boolean> {
    const now = Date.now();
    const cached = this.matchExistsCache.get(matchId);
    if (cached && cached.expiresAt > now) return cached.pending;

    const entry: { expiresAt: number; pending: Promise<boolean> } = {
      expiresAt: Number.POSITIVE_INFINITY,
      pending: Promise.resolve(false),
    };
    const pending = this.checkMatchExists(matchId);
    entry.pending = pending;
    this.matchExistsCache.set(matchId, entry);
    try {
      const exists = await pending;
      entry.expiresAt = Date.now() + 5_000;
      return exists;
    } catch (error) {
      if (this.matchExistsCache.get(matchId) === entry) this.matchExistsCache.delete(matchId);
      throw error;
    }
  }

  /** Repair reordered/missed live Pub/Sub balls from PostgreSQL before resuming live delivery. */
  private async recoverLiveSession(session: ClientSession): Promise<void> {
    try {
      while (session.state === 'BUFFERING') {
        const historical = [...await this.fetchBallsSince(session.matchId, session.lastSentSeq)]
          .sort((a, b) => a.seq - b.seq);
        let sentHistorical = false;
        for (const ball of historical) {
          if (ball.seq <= session.lastSentSeq) continue;
          if (ball.seq !== session.lastSentSeq + 1) break;
          if (!this.sendEvent(session, ball, true)) return;
          sentHistorical = true;
        }

        const buffered = session.liveBuffer.splice(0, session.liveBuffer.length);
        const balls = buffered.filter((event): event is BallEventPayload => event.type === 'ball')
          .sort((a, b) => a.seq - b.seq);
        const otherEvents = buffered.filter((event) => event.type !== 'ball');
        for (const ball of balls) {
          if (ball.seq <= session.lastSentSeq) continue;
          if (ball.seq !== session.lastSentSeq + 1) {
            session.liveBuffer.push(ball);
            continue;
          }
          if (!this.sendEvent(session, ball, false)) return;
        }
        for (const event of otherEvents) {
          if (!this.sendEvent(session, event, false)) return;
        }

        if (session.liveBuffer.length === 0) {
          session.state = 'LIVE';
          return;
        }
        if (!sentHistorical && balls.every((ball) => ball.seq <= session.lastSentSeq)) {
          this.safeClose(session.ws, 1011, 'Delivery gap; reconnect to replay from PostgreSQL');
          this.removeSession(session);
          return;
        }
      }
    } catch (error) {
      logger.error('ws_live_gap_recovery_error', {
        matchId: session.matchId,
        lastSeq: session.lastSentSeq,
        error: error instanceof Error ? error.message : String(error),
      });
      this.safeClose(session.ws, 1011, 'Delivery recovery failed; reconnect to replay');
      this.removeSession(session);
    }
  }

  private async handleConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
    if (this.closed) {
      this.safeClose(ws, WS_CLOSE_CODES.SERVER_SHUTDOWN, 'Server shutting down');
      return;
    }

    const params = parseConnectionParams(req);
    if (!params) {
      this.safeClose(
        ws,
        WS_CLOSE_CODES.INVALID_PARAMS,
        'Invalid query parameters. Expected /ws?matchId=<id>&since=<seq>',
      );
      return;
    }

    const { matchId, since } = params;

    ws.on('error', (err) => {
      logger.debug('ws_client_error', { matchId, error: err.message });
    });

    let exists = false;
    try {
      exists = await this.matchExists(matchId);
    } catch (err) {
      logger.error('ws_match_check_error', {
        matchId,
        error: err instanceof Error ? err.message : String(err),
      });
      this.safeClose(ws, 1011, 'Transient server error');
      return;
    }

    if (!exists) {
      this.safeClose(ws, WS_CLOSE_CODES.MATCH_NOT_FOUND, `Match "${matchId}" not found`);
      return;
    }

    if (ws.readyState !== WebSocket.OPEN) {
      return;
    }

    const session: ClientSession = {
      ws,
      matchId,
      state: 'BUFFERING',
      lastSentSeq: since,
      liveBuffer: [],
      isAlive: true,
    };

    ws.on('pong', () => {
      session.isAlive = true;
    });

    ws.on('close', () => {
      this.removeSession(session);
    });

    // STEP 1: Subscribe & begin buffering live events BEFORE querying PostgreSQL.
    // This eliminates the race window between historical fetch and live subscription.
    this.addSession(session);

    try {
      // STEP 2: Replay historical persisted deliveries in ascending seq order.
      let cursor = since;
      while (session.state === 'BUFFERING') {
        const historicalBalls = await this.fetchBallsSince(matchId, cursor);
        if (session.state !== 'BUFFERING') {
          return;
        }

        const sorted = [...historicalBalls].sort((a, b) => a.seq - b.seq);
        if (sorted.length === 0) {
          break;
        }

        for (const ball of sorted) {
          if (ball.seq <= session.lastSentSeq) {
            continue;
          }
          const ok = this.sendEvent(session, ball, true);
          if (!ok) {
            return;
          }
          cursor = ball.seq;
        }

        if (sorted.length < this.replayBatchSize) {
          break;
        }
      }

      // STEP 3: Drain buffered live events sorted by seq, deduplicating <= lastSentSeq.
      while (session.state === 'BUFFERING' && session.liveBuffer.length > 0) {
        const batch = session.liveBuffer.splice(0, session.liveBuffer.length);
        const ballEvents = batch
          .filter((e): e is BallEventPayload => e.type === 'ball')
          .sort((a, b) => a.seq - b.seq);
        const otherEvents = batch.filter((e) => e.type !== 'ball');

        for (const ball of ballEvents) {
          if (ball.seq <= session.lastSentSeq) {
            continue;
          }
          if (!this.sendEvent(session, ball, false)) {
            return;
          }
        }

        for (const other of otherEvents) {
          if (!this.sendEvent(session, other, false)) {
            return;
          }
        }
      }

      // STEP 4: Transition atomically to LIVE mode (single-threaded event loop).
      if (session.state === 'BUFFERING') {
        session.state = 'LIVE';
      }
    } catch (err) {
      logger.error('ws_replay_error', {
        matchId,
        since,
        error: err instanceof Error ? err.message : String(err),
      });
      this.safeClose(ws, 1011, 'Replay failed; please reconnect');
      this.removeSession(session);
    }
  }

  public close(): Promise<void> {
    if (this.closed) {
      return Promise.resolve();
    }
    this.closed = true;

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.catchupTimer) {
      clearInterval(this.catchupTimer);
      this.catchupTimer = null;
    }

    for (const unsubscribe of this.roomUnsubscribers.values()) {
      unsubscribe();
    }
    this.roomUnsubscribers.clear();

    for (const room of this.rooms.values()) {
      for (const session of room) {
        session.state = 'CLOSED';
        this.safeClose(session.ws, WS_CLOSE_CODES.SERVER_SHUTDOWN, 'Server shutting down');
      }
      room.clear();
    }
    this.rooms.clear();

    return new Promise((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
