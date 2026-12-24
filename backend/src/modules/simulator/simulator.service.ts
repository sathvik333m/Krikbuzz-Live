import { randomUUID } from 'node:crypto';
import { MatchStatus } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { getRedisClient } from '../../db/redis.js';
import {
  advanceMatchLifecycle,
  recordDelivery,
} from '../matches/matches.service.js';
import { OutcomeGenerator } from './outcome-generator.js';

export interface SimulatorStatus {
  matchId: string;
  running: boolean;
  intervalMs: number;
  ticksExecuted: number;
  lastTickAt: string | null;
  lastError: string | null;
}

export interface DemoSimulatorOptions {
  matchId?: string;
  intervalMs?: number;
  outcomeGenerator?: OutcomeGenerator;
  inningsBreakTicks?: number;
  postMatchTicks?: number;
}

export class DemoSimulator {
  private static readonly lockTtlMs = 10_000;
  private static readonly renewScript = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";
  private static readonly releaseScript = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

  private readonly matchId: string;
  private readonly intervalMs: number;
  private readonly outcomeGenerator: OutcomeGenerator;
  private readonly inningsBreakTicks: number;
  private readonly postMatchTicks: number;

  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private inFlight = false;
  private pauseTicksRemaining = 0;
  private ticksExecuted = 0;
  private lastTickAt: string | null = null;
  private lastError: string | null = null;
  private readonly leaderToken = randomUUID();
  private isLeader = false;

  private get lockKey(): string {
    return `krikbuzz:simulator:${this.matchId}:leader`;
  }

  constructor(options: DemoSimulatorOptions = {}) {
    this.matchId = options.matchId ?? 'demo';
    // Enforce requirement: at least one delivery every 3 seconds (<= 3000 ms)
    const rawInterval = options.intervalMs ?? 2500;
    this.intervalMs = Math.min(3000, Math.max(50, rawInterval));
    this.outcomeGenerator = options.outcomeGenerator ?? new OutcomeGenerator();
    this.inningsBreakTicks = options.inningsBreakTicks ?? 2;
    this.postMatchTicks = options.postMatchTicks ?? 3;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public getStatus(): SimulatorStatus {
    return {
      matchId: this.matchId,
      running: this.running,
      intervalMs: this.intervalMs,
      ticksExecuted: this.ticksExecuted,
      lastTickAt: this.lastTickAt,
      lastError: this.lastError,
    };
  }

  /**
   * Starts the simulator safely. Calling start() when already running is a no-op
   * so duplicate simulator timers can never be created.
   */
  public start(): boolean {
    if (this.running) {
      logger.debug('simulator_already_running', { matchId: this.matchId });
      return false;
    }

    this.running = true;
    this.lastError = null;
    logger.info('simulator_started', {
      matchId: this.matchId,
      intervalMs: this.intervalMs,
    });

    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref();

    return true;
  }

  public stop(): boolean {
    if (!this.running) {
      return false;
    }

    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.running = false;
    this.pauseTicksRemaining = 0;
    void this.releaseLeadership();

    logger.info('simulator_stopped', { matchId: this.matchId });
    return true;
  }

  public async tick(): Promise<void> {
    if (this.inFlight) {
      return;
    }
    this.inFlight = true;

    try {
      if (!(await this.acquireOrRenewLeadership())) return;
      const match = await prisma.match.findUnique({
        where: { id: this.matchId },
        select: { id: true, status: true, isDemo: true },
      });

      if (!match) {
        this.lastError = `Match "${this.matchId}" not found`;
        return;
      }

      if (match.status === MatchStatus.INNINGS_BREAK) {
        if (this.pauseTicksRemaining > 0) {
          this.pauseTicksRemaining -= 1;
          return;
        }
        await advanceMatchLifecycle(this.matchId);
        this.lastTickAt = new Date().toISOString();
        return;
      }

      if (match.status === MatchStatus.COMPLETED) {
        if (!match.isDemo) {
          this.stop();
          return;
        }
        if (this.pauseTicksRemaining > 0) {
          this.pauseTicksRemaining -= 1;
          return;
        }
        await advanceMatchLifecycle(this.matchId);
        this.lastTickAt = new Date().toISOString();
        return;
      }

      if (match.status !== MatchStatus.LIVE) {
        return;
      }

      const deliveryInput = this.outcomeGenerator.nextDelivery();
      const result = await recordDelivery(this.matchId, deliveryInput);

      if (result.matchStatus === MatchStatus.INNINGS_BREAK) {
        this.pauseTicksRemaining = this.inningsBreakTicks;
      } else if (result.matchStatus === MatchStatus.COMPLETED) {
        this.pauseTicksRemaining = this.postMatchTicks;
      }

      this.ticksExecuted += 1;
      this.lastTickAt = new Date().toISOString();
      this.lastError = null;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.lastError = message;
      logger.error('simulator_tick_error', {
        matchId: this.matchId,
        error: message,
      });
    } finally {
      this.inFlight = false;
    }
  }

  private async acquireOrRenewLeadership(): Promise<boolean> {
    if (!env.REDIS_URL || env.NODE_ENV === 'test') return true;
    const redis = getRedisClient();
    if (!redis) return false;

    try {
      // The shared Redis client is lazy so servers can boot while Redis recovers.
      // Establish the first connection before issuing a command with offline queuing disabled.
      if (redis.status === 'wait') await redis.connect();
      if (redis.status !== 'ready') return false;

      if (this.isLeader) {
        const renewed = await redis.eval(
          DemoSimulator.renewScript,
          1,
          this.lockKey,
          this.leaderToken,
          String(DemoSimulator.lockTtlMs),
        );
        if (renewed === 1) return true;
        this.isLeader = false;
      }

      const result = await redis.set(
        this.lockKey,
        this.leaderToken,
        'PX',
        DemoSimulator.lockTtlMs,
        'NX',
      );
      this.isLeader = result === 'OK';
      return this.isLeader;
    } catch (error) {
      this.isLeader = false;
      logger.warn('simulator_leadership_unavailable', {
        matchId: this.matchId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  private async releaseLeadership(): Promise<void> {
    if (!this.isLeader) return;
    this.isLeader = false;
    const redis = getRedisClient();
    if (!redis) return;
    try {
      await redis.eval(DemoSimulator.releaseScript, 1, this.lockKey, this.leaderToken);
    } catch (error) {
      logger.warn('simulator_leadership_release_failed', {
        matchId: this.matchId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

export const demoSimulator = new DemoSimulator({
  matchId: 'demo',
  intervalMs: Number(process.env.DEMO_SIM_INTERVAL_MS ?? 2500),
});
