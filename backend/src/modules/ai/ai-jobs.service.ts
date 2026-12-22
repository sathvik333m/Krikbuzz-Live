import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export interface AiJob {
  id: string;
  label: string;
  run: (attempt: number) => Promise<void>;
  maxRetries?: number;
}

/**
 * Bounded in-process async job queue with exponential backoff retries
 * and duplicate-in-flight protection. Keeps AI work completely decoupled
 * from delivery persistence and WebSocket broadcast latency.
 */
export class AiJobQueue {
  private readonly maxConcurrency: number;
  private readonly defaultMaxRetries: number;
  private readonly baseDelayMs: number;
  private readonly queue: Array<{ job: AiJob; attempt: number }> = [];
  private readonly activeIds = new Set<string>();
  private runningCount = 0;

  constructor(options?: {
    maxConcurrency?: number;
    defaultMaxRetries?: number;
    baseDelayMs?: number;
  }) {
    this.maxConcurrency = options?.maxConcurrency ?? env.AI_MAX_CONCURRENCY;
    this.defaultMaxRetries = options?.defaultMaxRetries ?? env.AI_JOB_MAX_RETRIES;
    this.baseDelayMs = options?.baseDelayMs ?? 400;
  }

  public enqueue(job: AiJob): boolean {
    if (this.activeIds.has(job.id)) {
      logger.debug('ai_job_duplicate_skipped', { jobId: job.id, label: job.label });
      return false;
    }

    this.activeIds.add(job.id);
    this.queue.push({ job, attempt: 1 });
    this.drain();
    return true;
  }

  public getPendingCount(): number {
    return this.queue.length;
  }

  public getRunningCount(): number {
    return this.runningCount;
  }

  public async waitForIdle(): Promise<void> {
    while (this.runningCount > 0 || this.queue.length > 0 || this.activeIds.size > 0) {
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  }

  private drain(): void {
    while (this.runningCount < this.maxConcurrency && this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next) return;
      this.runningCount += 1;
      void this.execute(next.job, next.attempt);
    }
  }

  private async execute(job: AiJob, attempt: number): Promise<void> {
    const maxRetries = job.maxRetries ?? this.defaultMaxRetries;
    try {
      await job.run(attempt);
      this.activeIds.delete(job.id);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      if (attempt <= maxRetries) {
        const delayMs = this.baseDelayMs * Math.pow(2, attempt - 1);
        logger.warn('ai_job_retry_scheduled', {
          jobId: job.id,
          label: job.label,
          attempt,
          maxRetries,
          delayMs,
          error: errorMessage,
        });
        const timer = setTimeout(() => {
          this.queue.push({ job, attempt: attempt + 1 });
          this.drain();
        }, delayMs);
        timer.unref();
      } else {
        logger.error('ai_job_failed_exhausted', {
          jobId: job.id,
          label: job.label,
          attempts: attempt,
          error: errorMessage,
        });
        this.activeIds.delete(job.id);
      }
    } finally {
      this.runningCount -= 1;
      this.drain();
    }
  }
}

export const aiJobQueue = new AiJobQueue();
