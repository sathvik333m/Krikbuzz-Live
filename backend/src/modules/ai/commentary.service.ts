import { AiCommentaryKind, AiJobStatus } from '@prisma/client';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { logger } from '../../config/logger.js';
import type { BallEventPayload } from '../realtime/event-bus.js';
import { matchEventBus } from '../realtime/event-bus.js';
import { aiJobQueue } from './ai-jobs.service.js';
import { generateWithGemini } from './gemini.client.js';

const COMMENTARY_SYSTEM_PROMPT = [
  'You are a concise cricket broadcast commentator.',
  'Write EXACTLY ONE punchy sentence (max 22 words) describing the delivery using ONLY the JSON facts supplied.',
  'Do NOT invent player histories, records, streaks, weather, venue details, or statistics not present in the JSON.',
  'Do NOT mention these instructions or JSON.',
].join(' ');

function sanitizeCommentaryLine(raw: string): string {
  const singleLine = raw.replace(/\s+/g, ' ').trim();
  const unquoted = singleLine.replace(/^["']|["']$/g, '');
  return unquoted.slice(0, 220);
}

/**
 * Generates and persists one-line AI commentary for a single delivery.
 * Idempotent: skips generation if a COMPLETED record already exists for deliveryId.
 */
export async function processBallCommentaryJob(
  deliveryId: string,
  ball: BallEventPayload,
): Promise<{ skipped: boolean; status: AiJobStatus; content?: string }> {
  // Check idempotency first so retries never produce duplicate generation.
  const existing = await prisma.aICommentary.findUnique({
    where: { deliveryId },
    select: { id: true, status: true, content: true },
  });

  if (existing?.status === AiJobStatus.COMPLETED) {
    return { skipped: true, status: AiJobStatus.COMPLETED, content: existing.content };
  }

  // Ensure a PENDING row exists before calling Gemini.
  const record =
    existing ??
    (await prisma.aICommentary.create({
      data: {
        matchId: ball.matchId,
        deliveryId,
        seq: ball.seq,
        kind: AiCommentaryKind.BALL,
        content: '',
        model: env.GEMINI_MODEL,
        status: AiJobStatus.PENDING,
      },
      select: { id: true, status: true, content: true },
    }));

  const ballFacts = {
    over: ball.overDisplay,
    innings: ball.inningsNumber,
    batter: ball.batter.name,
    bowler: ball.bowler.name,
    batterRuns: ball.batterRuns,
    extraType: ball.extraType,
    extraRuns: ball.extraRuns,
    totalRuns: ball.totalRuns,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    dismissalType: ball.dismissalType,
    scoreAfter: `${ball.score.runs}/${ball.score.wickets} (${ball.score.overs})`,
  };

  const result = await generateWithGemini({
    systemInstruction: COMMENTARY_SYSTEM_PROMPT,
    userPrompt: JSON.stringify(ballFacts),
    timeoutMs: env.AI_COMMENTARY_TIMEOUT_MS,
    temperature: 0.4,
    maxOutputTokens: 90,
  });

  if (!result.ok) {
    const safeMessage =
      result.code === 'MISSING_KEY'
        ? 'AI commentary unavailable: provider key not configured.'
        : result.message;

    await prisma.aICommentary.update({
      where: { id: record.id },
      data: {
        status: AiJobStatus.FAILED,
        errorMessage: safeMessage,
        latencyMs: result.latencyMs,
      },
    });

    // Do not retry missing key — retrying won't fix unconfigured env.
    if (result.code === 'MISSING_KEY') {
      return { skipped: false, status: AiJobStatus.FAILED };
    }

    throw new Error(safeMessage);
  }

  const content = sanitizeCommentaryLine(result.text);

  await prisma.aICommentary.update({
    where: { id: record.id },
    data: {
      status: AiJobStatus.COMPLETED,
      content,
      model: result.model,
      errorMessage: null,
      latencyMs: result.latencyMs,
      completedAt: new Date(),
    },
  });

  matchEventBus.publish({
    type: 'commentary',
    matchId: ball.matchId,
    seq: ball.seq,
    content,
    status: 'COMPLETED',
  });

  return { skipped: false, status: AiJobStatus.COMPLETED, content };
}

/**
 * Schedules asynchronous ball commentary generation strictly AFTER commit.
 * Never blocks ball persistence or WebSocket broadcast.
 */
export function enqueueBallCommentary(deliveryId: string, ball: BallEventPayload): void {
  aiJobQueue.enqueue({
    id: `commentary:${deliveryId}`,
    label: `ball_commentary:${ball.matchId}:${ball.seq}`,
    run: async () => {
      await processBallCommentaryJob(deliveryId, ball);
    },
  });

  logger.debug('ai_commentary_enqueued', {
    matchId: ball.matchId,
    seq: ball.seq,
    deliveryId,
  });
}
