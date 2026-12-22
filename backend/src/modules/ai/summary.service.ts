import { AiCommentaryKind, AiJobStatus } from '@prisma/client';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { logger } from '../../config/logger.js';
import { formatOvers } from '../cricket-engine/index.js';
import { matchEventBus } from '../realtime/event-bus.js';
import { aiJobQueue } from './ai-jobs.service.js';
import { generateWithGemini } from './gemini.client.js';

const SUMMARY_SYSTEM_PROMPT = [
  'You are a factual cricket analyst.',
  'Given ONLY the JSON summary of a completed innings, write EXACTLY 3 concise highlights.',
  'Respond ONLY with raw JSON matching: {"highlights": ["...", "...", "..."]}.',
  'Do NOT invent player records, histories, or statistics not present in the JSON.',
  'Do NOT include markdown fences.',
].join(' ');

export interface InningsSummaryDto {
  id: string;
  matchId: string;
  inningsId: string;
  inningsNumber: number;
  status: AiJobStatus;
  content: string;
  highlights: string[];
  model: string;
  completedAt: string | null;
}

function parseHighlights(text: string): string[] {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const parsed = JSON.parse(cleaned) as { highlights?: unknown };
  if (!Array.isArray(parsed.highlights)) {
    throw new Error('AI summary response did not contain a highlights array.');
  }
  const items = parsed.highlights
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim().slice(0, 220));
  if (items.length === 0) {
    throw new Error('AI summary response returned empty highlights.');
  }
  return items.slice(0, 3);
}

/**
 * Generates and persists a grounded 3-highlight summary for a completed innings.
 * Idempotent per inningsId.
 */
export async function processInningsSummaryJob(
  matchId: string,
  inningsId: string,
): Promise<{ skipped: boolean; status: AiJobStatus; highlights?: string[] }> {
  const existing = await prisma.aICommentary.findFirst({
    where: {
      inningsId,
      kind: AiCommentaryKind.INNINGS_SUMMARY,
    },
    select: { id: true, status: true, content: true },
  });

  if (existing?.status === AiJobStatus.COMPLETED) {
    return { skipped: true, status: AiJobStatus.COMPLETED };
  }

  const innings = await prisma.innings.findUnique({
    where: { id: inningsId },
    include: {
      battingTeam: { select: { name: true, code: true } },
      bowlingTeam: { select: { name: true, code: true } },
      battingStats: {
        include: { player: { select: { name: true } } },
        orderBy: [{ runs: 'desc' }, { ballsFaced: 'asc' }],
        take: 3,
      },
      bowlingStats: {
        include: { player: { select: { name: true } } },
        orderBy: [{ wickets: 'desc' }, { runsConceded: 'asc' }],
        take: 3,
      },
    },
  });

  if (!innings) {
    return { skipped: true, status: AiJobStatus.FAILED };
  }

  const record =
    existing ??
    (await prisma.aICommentary.create({
      data: {
        matchId,
        inningsId,
        kind: AiCommentaryKind.INNINGS_SUMMARY,
        content: '',
        model: env.GEMINI_MODEL,
        status: AiJobStatus.PENDING,
      },
      select: { id: true, status: true, content: true },
    }));

  const facts = {
    inningsNumber: innings.inningsNumber,
    battingTeam: innings.battingTeam.name,
    bowlingTeam: innings.bowlingTeam.name,
    totalRuns: innings.runs,
    wickets: innings.wickets,
    overs: formatOvers(innings.legalBalls),
    extras: {
      wides: innings.wides,
      noBalls: innings.noBalls,
      byes: innings.byes,
      legByes: innings.legByes,
    },
    targetSet: innings.inningsNumber === 1 ? innings.runs + 1 : innings.targetRuns,
    topBatters: innings.battingStats.map((b) => ({
      name: b.player.name,
      runs: b.runs,
      balls: b.ballsFaced,
      fours: b.fours,
      sixes: b.sixes,
      isOut: b.isOut,
    })),
    topBowlers: innings.bowlingStats.map((b) => ({
      name: b.player.name,
      wickets: b.wickets,
      runsConceded: b.runsConceded,
      overs: formatOvers(b.legalBalls),
    })),
  };

  const result = await generateWithGemini({
    systemInstruction: SUMMARY_SYSTEM_PROMPT,
    userPrompt: JSON.stringify(facts),
    timeoutMs: env.AI_SUMMARY_TIMEOUT_MS,
    temperature: 0.25,
    maxOutputTokens: 280,
    responseMimeType: 'application/json',
  });

  if (!result.ok) {
    const safeMessage =
      result.code === 'MISSING_KEY'
        ? 'Innings summary unavailable: provider key not configured.'
        : result.message;

    await prisma.aICommentary.update({
      where: { id: record.id },
      data: {
        status: AiJobStatus.FAILED,
        errorMessage: safeMessage,
        latencyMs: result.latencyMs,
      },
    });

    if (result.code === 'MISSING_KEY') {
      return { skipped: false, status: AiJobStatus.FAILED };
    }
    throw new Error(safeMessage);
  }

  const highlights = parseHighlights(result.text);
  const content = highlights.join('\n');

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
    type: 'innings_summary',
    matchId,
    inningsId,
    inningsNumber: (innings.inningsNumber === 2 ? 2 : 1) as 1 | 2,
    highlights,
    content,
  });

  return { skipped: false, status: AiJobStatus.COMPLETED, highlights };
}

export function enqueueInningsSummary(matchId: string, inningsId: string): void {
  aiJobQueue.enqueue({
    id: `summary:${inningsId}`,
    label: `innings_summary:${matchId}:${inningsId}`,
    run: async () => {
      await processInningsSummaryJob(matchId, inningsId);
    },
  });

  logger.debug('ai_innings_summary_enqueued', { matchId, inningsId });
}

export async function getMatchSummaries(matchId: string): Promise<{
  matchId: string;
  summaries: InningsSummaryDto[];
}> {
  const rows = await prisma.aICommentary.findMany({
    where: {
      matchId,
      kind: AiCommentaryKind.INNINGS_SUMMARY,
      status: AiJobStatus.COMPLETED,
    },
    include: {
      innings: { select: { inningsNumber: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  return {
    matchId,
    summaries: rows.map((row) => ({
      id: row.id,
      matchId: row.matchId,
      inningsId: row.inningsId ?? '',
      inningsNumber: row.innings?.inningsNumber ?? 1,
      status: row.status,
      content: row.content,
      highlights: row.content
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
      model: row.model,
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    })),
  };
}
