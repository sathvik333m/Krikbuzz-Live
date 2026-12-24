import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { matchEventBus } from './event-bus.js';
import type { MatchDomainEvent, MatchEventBus } from './event-bus.js';

const CHANNEL = 'krikbuzz:match-events:v1';

interface Envelope {
  origin: string;
  event: MatchDomainEvent;
}

function isDomainEvent(value: unknown): value is MatchDomainEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<MatchDomainEvent>;
  if (typeof event.matchId !== 'string' || typeof event.type !== 'string') return false;
  if (event.type === 'ball') return Number.isSafeInteger(event.seq) && (event.seq ?? 0) > 0;
  return ['match_state', 'leaderboard_update', 'chat_message', 'commentary', 'innings_summary']
    .includes(event.type);
}

export class RedisEventBridge {
  private readonly origin = randomUUID();
  private readonly publisher: Redis;
  private readonly subscriber: Redis;
  private readonly unsubscribeLocal: () => void;
  private closed = false;
  private subscriptionActive = false;
  private subscriptionPromise: Promise<void> | null = null;

  constructor(
    private readonly bus: MatchEventBus = matchEventBus,
    redisUrl = env.REDIS_URL,
  ) {
    if (!redisUrl) throw new Error('REDIS_URL is required for Redis event fan-out');
    const options = { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false };
    this.publisher = new Redis(redisUrl, options);
    this.subscriber = new Redis(redisUrl, options);
    for (const [name, client] of [['publisher', this.publisher], ['subscriber', this.subscriber]] as const) {
      client.on('error', (error: Error) => logger.warn('redis_event_bridge_error', { client: name, error: error.message }));
      client.on('ready', () => logger.info('redis_event_bridge_ready', { client: name }));
      client.on('close', () => {
        if (name === 'subscriber') this.subscriptionActive = false;
        logger.warn('redis_event_bridge_disconnected', { client: name });
      });
    }
    this.subscriber.on('ready', this.ensureSubscription);
    this.subscriber.on('message', this.onMessage);
    this.unsubscribeLocal = this.bus.subscribeLocal((event) => {
      const envelope: Envelope = { origin: this.origin, event };
      void this.publisher.publish(CHANNEL, JSON.stringify(envelope)).catch((error: unknown) => {
        logger.warn('redis_event_publish_failed', {
          matchId: event.matchId,
          type: event.type,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    });
  }

  public async start(): Promise<void> {
    try {
      await Promise.all([this.publisher.connect(), this.subscriber.connect()]);
      await this.ensureSubscription();
    } catch (error) {
      logger.warn('redis_event_bridge_start_failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private readonly ensureSubscription = async (): Promise<void> => {
    if (this.closed || this.subscriptionActive) return;
    if (this.subscriptionPromise) return this.subscriptionPromise;
    this.subscriptionPromise = (async () => {
      try {
        if (this.subscriber.status !== 'ready') return;
        await this.subscriber.subscribe(CHANNEL);
        this.subscriptionActive = true;
        logger.info('redis_event_bridge_subscribed', { channel: CHANNEL });
      } catch (error) {
        logger.warn('redis_event_bridge_subscribe_failed', {
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        this.subscriptionPromise = null;
      }
    })();
    return this.subscriptionPromise;
  };

  public isReady(): boolean {
    return this.publisher.status === 'ready' && this.subscriber.status === 'ready';
  }

  private readonly onMessage = (channel: string, raw: string): void => {
    if (channel !== CHANNEL || this.closed) return;
    try {
      const envelope = JSON.parse(raw) as Partial<Envelope>;
      if (envelope.origin === this.origin || !isDomainEvent(envelope.event)) return;
      this.bus.publishRemote(envelope.event);
    } catch {
      logger.warn('redis_event_invalid_payload', { channel: CHANNEL });
    }
  };

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribeLocal();
    this.subscriber.off('message', this.onMessage);
    this.subscriber.off('ready', this.ensureSubscription);
    await Promise.allSettled([this.publisher.quit(), this.subscriber.quit()]);
  }
}
