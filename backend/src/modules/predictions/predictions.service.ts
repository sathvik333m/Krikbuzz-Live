import type { Prisma } from '@prisma/client';
import {
  InningsStatus,
  MatchStatus,
  PredictionBucket,
  PredictionStatus,
} from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import {
  ConflictError,
  NotFoundError,
} from '../../shared/errors.js';
import type { PredictionBucketApi, SubmitPredictionInput } from './predictions.schema.js';

export const POINTS_EXACT = 10;
export const POINTS_ADJACENT = 3;
export const POINTS_MISS = 0;

const BUCKET_ORDER: PredictionBucket[] = [
  PredictionBucket.B0_5,
  PredictionBucket.B6_10,
  PredictionBucket.B11_PLUS,
];

export function apiBucketToDb(bucket: PredictionBucketApi): PredictionBucket {
  switch (bucket) {
    case '0-5':
      return PredictionBucket.B0_5;
    case '6-10':
      return PredictionBucket.B6_10;
    case '11+':
      return PredictionBucket.B11_PLUS;
  }
}

export function dbBucketToApi(bucket: PredictionBucket): PredictionBucketApi {
  switch (bucket) {
    case PredictionBucket.B0_5:
      return '0-5';
    case PredictionBucket.B6_10:
      return '6-10';
    case PredictionBucket.B11_PLUS:
      return '11+';
  }
}

export function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) {
    return PredictionBucket.B0_5;
  }
  if (runs <= 10) {
    return PredictionBucket.B6_10;
  }
  return PredictionBucket.B11_PLUS;
}

export function scorePredictionBucket(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): { points: number; isExact: boolean; isAdjacent: boolean } {
  const predictedIdx = BUCKET_ORDER.indexOf(predicted);
  const actualIdx = BUCKET_ORDER.indexOf(actual);
  const distance = Math.abs(predictedIdx - actualIdx);

  if (distance === 0) {
    return { points: POINTS_EXACT, isExact: true, isAdjacent: false };
  }
  if (distance === 1) {
    return { points: POINTS_ADJACENT, isExact: false, isAdjacent: true };
  }
  return { points: POINTS_MISS, isExact: false, isAdjacent: false };
}

export interface PredictionDto {
  id: string;
  matchId: string;
  edition: number;
  innings: number;
  over: number;
  bucket: PredictionBucketApi;
  status: PredictionStatus;
  actualRuns: number | null;
  pointsAwarded: number;
  createdAt: string;
  settledAt: string | null;
}

export interface LeaderboardEntryDto {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  correctCount: number;
  totalPredictions: number;
  currentStreak: number;
}

function toPredictionDto(row: {
  id: string;
  matchId: string;
  edition: number;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  actualRuns: number | null;
  pointsAwarded: number;
  createdAt: Date;
  settledAt: Date | null;
}): PredictionDto {
  return {
    id: row.id,
    matchId: row.matchId,
    edition: row.edition,
    innings: row.inningsNumber,
    over: row.overNumber,
    bucket: dbBucketToApi(row.bucket),
    status: row.status,
    actualRuns: row.actualRuns,
    pointsAwarded: row.pointsAwarded,
    createdAt: row.createdAt.toISOString(),
    settledAt: row.settledAt ? row.settledAt.toISOString() : null,
  };
}

/**
 * Submits a prediction for an upcoming over inside a row-locked PostgreSQL transaction.
 * Guarantees:
 * - Authoritative server-side locking against over-start races.
 * - One prediction per user per match/edition/innings/over (duplicates return 409).
 */
export async function submitPrediction(
  matchId: string,
  userId: string,
  input: SubmitPredictionInput,
): Promise<{ prediction: PredictionDto }> {
  try {
    const created = await prisma.$transaction(async (tx) => {
      // Lock the match row so concurrent delivery recording / over-start cannot race past lock check.
      await tx.$queryRaw`SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE`;

      const match = await tx.match.findUnique({
        where: { id: matchId },
        include: {
          innings: true,
        },
      });

      if (!match) {
        throw new NotFoundError(`Match "${matchId}" not found`);
      }

      if (match.status === MatchStatus.COMPLETED || match.status === MatchStatus.SCHEDULED) {
        throw new ConflictError(
          `Predictions are closed while match status is ${match.status}`,
          'PREDICTION_LOCKED',
        );
      }

      const targetInnings = match.innings.find(
        (inn) => inn.edition === match.edition && inn.inningsNumber === input.innings,
      );

      if (targetInnings) {
        if (targetInnings.status === InningsStatus.COMPLETED) {
          throw new ConflictError(
            `Innings ${input.innings} has already completed`,
            'PREDICTION_LOCKED',
          );
        }

        const completedOvers = Math.floor(targetInnings.legalBalls / 6);
        if (input.over < completedOvers) {
          throw new ConflictError(
            `Over ${input.over} has already finished`,
            'PREDICTION_LOCKED',
          );
        }

        // Reject if ANY delivery (legal or illegal) has already been bowled in this over.
        const existingBallsInOver = await tx.delivery.count({
          where: {
            inningsId: targetInnings.id,
            overNumber: input.over,
          },
        });

        if (existingBallsInOver > 0) {
          throw new ConflictError(
            `Over ${input.over} has already started and is locked for predictions`,
            'PREDICTION_LOCKED',
          );
        }
      } else {
        // Only allow predicting innings 2 ahead of time while innings 1 is still active / on break.
        if (input.innings !== 2) {
          throw new ConflictError(
            `Innings ${input.innings} is not available for predictions`,
            'PREDICTION_LOCKED',
          );
        }
      }

      const duplicate = await tx.prediction.findUnique({
        where: {
          matchId_edition_inningsNumber_overNumber_userId: {
            matchId: match.id,
            edition: match.edition,
            inningsNumber: input.innings,
            overNumber: input.over,
            userId,
          },
        },
        select: { id: true },
      });

      if (duplicate) {
        throw new ConflictError(
          `You have already submitted a prediction for innings ${input.innings}, over ${input.over}`,
          'DUPLICATE_PREDICTION',
        );
      }

      return tx.prediction.create({
        data: {
          matchId: match.id,
          edition: match.edition,
          inningsNumber: input.innings,
          overNumber: input.over,
          userId,
          bucket: apiBucketToDb(input.bucket),
          status: PredictionStatus.PENDING,
        },
      });
    });

    return { prediction: toPredictionDto(created) };
  } catch (err) {
    // Handle race condition hitting PostgreSQL unique constraint directly.
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: string }).code === 'P2002'
    ) {
      throw new ConflictError(
        `You have already submitted a prediction for innings ${input.innings}, over ${input.over}`,
        'DUPLICATE_PREDICTION',
      );
    }
    throw err;
  }
}

/**
 * Settles all unsettled predictions for a completed over inside the caller's
 * PostgreSQL transaction, using authoritative `deliveries` rows only.
 */
export async function settleOverPredictionsTx(
  tx: Prisma.TransactionClient,
  params: {
    matchId: string;
    edition: number;
    inningsId: string;
    inningsNumber: 1 | 2;
    overNumber: number;
  },
): Promise<{ settledCount: number; actualRuns: number }> {
  const aggregate = await tx.delivery.aggregate({
    where: {
      inningsId: params.inningsId,
      overNumber: params.overNumber,
    },
    _sum: {
      totalRuns: true,
    },
    _count: {
      _all: true,
    },
  });

  if (aggregate._count._all === 0) {
    return { settledCount: 0, actualRuns: 0 };
  }

  const actualRuns = aggregate._sum.totalRuns ?? 0;
  const actualBucket = runsToBucket(actualRuns);

  const pendingPredictions = await tx.prediction.findMany({
    where: {
      matchId: params.matchId,
      edition: params.edition,
      inningsNumber: params.inningsNumber,
      overNumber: params.overNumber,
      status: { in: [PredictionStatus.PENDING, PredictionStatus.LOCKED] },
    },
  });

  if (pendingPredictions.length === 0) {
    return { settledCount: 0, actualRuns };
  }

  const settledAt = new Date();

  for (const pred of pendingPredictions) {
    const scored = scorePredictionBucket(pred.bucket, actualBucket);

    await tx.prediction.update({
      where: { id: pred.id },
      data: {
        status: PredictionStatus.SETTLED,
        actualRuns,
        pointsAwarded: scored.points,
        settledAt,
      },
    });

    const existingScore = await tx.predictionScore.findUnique({
      where: {
        matchId_edition_userId: {
          matchId: params.matchId,
          edition: params.edition,
          userId: pred.userId,
        },
      },
    });

    if (existingScore) {
      await tx.predictionScore.update({
        where: { id: existingScore.id },
        data: {
          totalPoints: existingScore.totalPoints + scored.points,
          correctCount: existingScore.correctCount + (scored.isExact ? 1 : 0),
          totalPredictions: existingScore.totalPredictions + 1,
          currentStreak: scored.isExact ? existingScore.currentStreak + 1 : 0,
        },
      });
    } else {
      await tx.predictionScore.create({
        data: {
          matchId: params.matchId,
          edition: params.edition,
          userId: pred.userId,
          totalPoints: scored.points,
          correctCount: scored.isExact ? 1 : 0,
          totalPredictions: 1,
          currentStreak: scored.isExact ? 1 : 0,
        },
      });
    }
  }

  return { settledCount: pendingPredictions.length, actualRuns };
}

export async function getLeaderboard(matchId: string): Promise<{
  matchId: string;
  edition: number;
  leaderboard: LeaderboardEntryDto[];
}> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, edition: true },
  });

  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found`);
  }

  const scores = await prisma.predictionScore.findMany({
    where: {
      matchId: match.id,
      edition: match.edition,
    },
    include: {
      user: { select: { id: true, name: true } },
    },
    orderBy: [
      { totalPoints: 'desc' },
      { correctCount: 'desc' },
      { totalPredictions: 'asc' },
      { user: { name: 'asc' } },
      { userId: 'asc' },
    ],
  });

  const leaderboard: LeaderboardEntryDto[] = scores.map((row, idx) => ({
    rank: idx + 1,
    userId: row.userId,
    name: row.user.name,
    totalPoints: row.totalPoints,
    correctCount: row.correctCount,
    totalPredictions: row.totalPredictions,
    currentStreak: row.currentStreak,
  }));

  return {
    matchId: match.id,
    edition: match.edition,
    leaderboard,
  };
}

export async function getUserPredictions(
  matchId: string,
  userId: string,
): Promise<{ matchId: string; edition: number; predictions: PredictionDto[] }> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, edition: true },
  });

  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found`);
  }

  const rows = await prisma.prediction.findMany({
    where: {
      matchId: match.id,
      edition: match.edition,
      userId,
    },
    orderBy: [{ inningsNumber: 'desc' }, { overNumber: 'desc' }],
    take: 20,
  });

  return {
    matchId: match.id,
    edition: match.edition,
    predictions: rows.map(toPredictionDto),
  };
}
