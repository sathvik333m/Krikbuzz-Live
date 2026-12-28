import type { Prisma } from '@prisma/client';
import {
  InningsStatus,
  MatchStatus,
  PlayerRole,
} from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../shared/errors.js';
import {
  applyDelivery,
  calculateEconomyRate,
  calculateRequiredRunRate,
  calculateRunRate,
  calculateStrikeRate,
  formatOvers,
  ScoringRuleError,
} from '../cricket-engine/index.js';
import type {
  BatterStats,
  BowlerStats,
  DeliveryInput,
  DismissalType,
  ExtraType,
  InningsState,
  MatchState,
  TransitionEvent,
} from '../cricket-engine/index.js';
import { matchEventBus } from '../realtime/event-bus.js';
import type {
  BallEventPayload,
  LeaderboardUpdateEventPayload,
  MatchStateEventPayload,
} from '../realtime/event-bus.js';
import { settleOverPredictionsTx } from '../predictions/predictions.service.js';
import { enqueueBallCommentary } from '../ai/commentary.service.js';
import { enqueueInningsSummary } from '../ai/summary.service.js';

export interface MatchSummaryDto {
  id: string;
  title: string;
  format: string;
  venue: string;
  status: MatchStatus;
  edition: number;
  isDemo: boolean;
  simEnabled: boolean;
  currentInningsNumber: number;
  lastSeq: number;
  targetRuns: number | null;
  resultSummary: string | null;
  teamA: {
    id: string;
    code: string;
    name: string;
    shortName: string;
    primaryColor: string;
  };
  teamB: {
    id: string;
    code: string;
    name: string;
    shortName: string;
    primaryColor: string;
  };
  currentInnings: {
    inningsNumber: number;
    battingTeamCode: string;
    bowlingTeamCode: string;
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    crr: number;
    rrr: number | null;
    extras: {
      wides: number;
      noBalls: number;
      byes: number;
      legByes: number;
      total: number;
    };
  } | null;
}

export interface BallsSinceResponse {
  matchId: string;
  since: number;
  lastSeq: number;
  balls: BallEventPayload[];
}

export interface RecordDeliveryResult {
  ball: BallEventPayload;
  matchStatus: MatchStatus;
  edition: number;
  events: TransitionEvent[];
}

function buildDismissalText(
  dismissalType: DismissalType,
  bowlerName: string,
  fielderName?: string | null,
): string {
  switch (dismissalType) {
    case 'BOWLED':
      return `b ${bowlerName}`;
    case 'LBW':
      return `lbw b ${bowlerName}`;
    case 'CAUGHT':
      return fielderName ? `c ${fielderName} b ${bowlerName}` : `c & b ${bowlerName}`;
    case 'STUMPED':
      return fielderName ? `st ${fielderName} b ${bowlerName}` : `st b ${bowlerName}`;
    case 'HIT_WICKET':
      return `hit wicket b ${bowlerName}`;
    case 'RUN_OUT':
      return fielderName ? `run out (${fielderName})` : 'run out';
    default:
      return '';
  }
}

export function mapDeliveryToEvent(row: {
  matchId: string;
  edition: number;
  seq: number;
  inningsNumber: number;
  overNumber: number;
  ballInOver: number;
  overDisplay: string;
  isLegal: boolean;
  batterId: string;
  bowlerId: string;
  batterRuns: number;
  extraType: ExtraType;
  extraRuns: number;
  totalRuns: number;
  isWicket: boolean;
  dismissalType: DismissalType;
  inningsRunsAfter: number;
  inningsWicketsAfter: number;
  inningsLegalBallsAfter: number;
  createdAt: Date;
  targetRuns: number | null;
  batterName: string;
  bowlerName: string;
  commentary?: string | null;
}): BallEventPayload {
  const inningsNumber = (row.inningsNumber === 2 ? 2 : 1) as 1 | 2;
  return {
    type: 'ball',
    matchId: row.matchId,
    edition: row.edition,
    seq: row.seq,
    inningsNumber,
    overNumber: row.overNumber,
    ballInOver: row.ballInOver,
    overDisplay: row.overDisplay,
    isLegal: row.isLegal,
    batter: { id: row.batterId, name: row.batterName },
    bowler: { id: row.bowlerId, name: row.bowlerName },
    batterRuns: row.batterRuns,
    extraType: row.extraType,
    extraRuns: row.extraRuns,
    totalRuns: row.totalRuns,
    isWicket: row.isWicket,
    dismissalType: row.dismissalType,
    score: {
      runs: row.inningsRunsAfter,
      wickets: row.inningsWicketsAfter,
      legalBalls: row.inningsLegalBallsAfter,
      overs: row.overDisplay,
      crr: calculateRunRate(row.inningsRunsAfter, row.inningsLegalBallsAfter),
      rrr: calculateRequiredRunRate(
        inningsNumber === 2 ? row.targetRuns : null,
        row.inningsRunsAfter,
        row.inningsLegalBallsAfter,
      ),
    },
    ...(row.commentary ? { commentary: row.commentary } : {}),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listMatches(): Promise<{ matches: MatchSummaryDto[] }> {
  const matches = await prisma.match.findMany({
    orderBy: [{ isDemo: 'desc' }, { createdAt: 'asc' }],
    include: {
      teamA: true,
      teamB: true,
      innings: {
        include: {
          battingTeam: true,
          bowlingTeam: true,
        },
        orderBy: [{ edition: 'desc' }, { inningsNumber: 'desc' }],
      },
    },
  });

  const summaries: MatchSummaryDto[] = matches.map((match) => {
    const activeInnings =
      match.innings.find(
        (inn) => inn.edition === match.edition && inn.inningsNumber === match.currentInningsNumber,
      ) ??
      match.innings.find((inn) => inn.edition === match.edition) ??
      null;

    return {
      id: match.id,
      title: match.title,
      format: match.format,
      venue: match.venue,
      status: match.status,
      edition: match.edition,
      isDemo: match.isDemo,
      simEnabled: match.simEnabled,
      currentInningsNumber: match.currentInningsNumber,
      lastSeq: match.nextSeq,
      targetRuns: match.targetRuns,
      resultSummary: match.resultSummary,
      teamA: {
        id: match.teamA.id,
        code: match.teamA.code,
        name: match.teamA.name,
        shortName: match.teamA.shortName,
        primaryColor: match.teamA.primaryColor,
      },
      teamB: {
        id: match.teamB.id,
        code: match.teamB.code,
        name: match.teamB.name,
        shortName: match.teamB.shortName,
        primaryColor: match.teamB.primaryColor,
      },
      currentInnings: activeInnings
        ? {
            inningsNumber: activeInnings.inningsNumber,
            battingTeamCode: activeInnings.battingTeam.code,
            bowlingTeamCode: activeInnings.bowlingTeam.code,
            runs: activeInnings.runs,
            wickets: activeInnings.wickets,
            legalBalls: activeInnings.legalBalls,
            overs: formatOvers(activeInnings.legalBalls),
            crr: calculateRunRate(activeInnings.runs, activeInnings.legalBalls),
            rrr: calculateRequiredRunRate(
              activeInnings.inningsNumber === 2 ? match.targetRuns : null,
              activeInnings.runs,
              activeInnings.legalBalls,
            ),
            extras: {
              wides: activeInnings.wides,
              noBalls: activeInnings.noBalls,
              byes: activeInnings.byes,
              legByes: activeInnings.legByes,
              total:
                activeInnings.wides +
                activeInnings.noBalls +
                activeInnings.byes +
                activeInnings.legByes,
            },
          }
        : null,
    };
  });

  return { matches: summaries };
}

export async function getMatchDetail(matchId: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      teamA: true,
      teamB: true,
      winnerTeam: true,
      innings: {
        where: undefined,
        include: {
          battingTeam: true,
          bowlingTeam: true,
          currentStriker: true,
          currentNonStriker: true,
          currentBowler: true,
          battingStats: {
            include: { player: true },
            orderBy: { battingOrder: 'asc' },
          },
          bowlingStats: {
            include: { player: true },
          },
        },
        orderBy: [{ edition: 'desc' }, { inningsNumber: 'asc' }],
      },
    },
  });

  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found`);
  }

  const currentEditionInnings = match.innings
    .filter((inn) => inn.edition === match.edition)
    .map((inn) => ({
      id: inn.id,
      inningsNumber: inn.inningsNumber,
      status: inn.status,
      battingTeam: {
        id: inn.battingTeam.id,
        code: inn.battingTeam.code,
        name: inn.battingTeam.name,
      },
      bowlingTeam: {
        id: inn.bowlingTeam.id,
        code: inn.bowlingTeam.code,
        name: inn.bowlingTeam.name,
      },
      runs: inn.runs,
      wickets: inn.wickets,
      legalBalls: inn.legalBalls,
      overs: formatOvers(inn.legalBalls),
      crr: calculateRunRate(inn.runs, inn.legalBalls),
      rrr: calculateRequiredRunRate(
        inn.inningsNumber === 2 ? match.targetRuns : null,
        inn.runs,
        inn.legalBalls,
      ),
      extras: {
        wides: inn.wides,
        noBalls: inn.noBalls,
        byes: inn.byes,
        legByes: inn.legByes,
        total: inn.wides + inn.noBalls + inn.byes + inn.legByes,
      },
      currentStriker: inn.currentStriker
        ? { id: inn.currentStriker.id, name: inn.currentStriker.name }
        : null,
      currentNonStriker: inn.currentNonStriker
        ? { id: inn.currentNonStriker.id, name: inn.currentNonStriker.name }
        : null,
      currentBowler: inn.currentBowler
        ? { id: inn.currentBowler.id, name: inn.currentBowler.name }
        : null,
      battingScorecard: inn.battingStats.map((bs) => ({
        playerId: bs.playerId,
        name: bs.player.name,
        battingOrder: bs.battingOrder,
        runs: bs.runs,
        ballsFaced: bs.ballsFaced,
        fours: bs.fours,
        sixes: bs.sixes,
        strikeRate: calculateStrikeRate(bs.runs, bs.ballsFaced),
        isOut: bs.isOut,
        dismissalType: bs.dismissalType,
        dismissalText: bs.dismissalText,
      })),
      bowlingScorecard: inn.bowlingStats.map((bw) => ({
        playerId: bw.playerId,
        name: bw.player.name,
        legalBalls: bw.legalBalls,
        overs: formatOvers(bw.legalBalls),
        maidens: bw.maidens,
        runsConceded: bw.runsConceded,
        wickets: bw.wickets,
        wides: bw.wides,
        noBalls: bw.noBalls,
        economy: calculateEconomyRate(bw.runsConceded, bw.legalBalls),
      })),
    }));

  return {
    id: match.id,
    title: match.title,
    format: match.format,
    venue: match.venue,
    status: match.status,
    edition: match.edition,
    isDemo: match.isDemo,
    simEnabled: match.simEnabled,
    currentInningsNumber: match.currentInningsNumber,
    lastSeq: match.nextSeq,
    targetRuns: match.targetRuns,
    winnerTeamId: match.winnerTeamId,
    resultSummary: match.resultSummary,
    teamA: {
      id: match.teamA.id,
      code: match.teamA.code,
      name: match.teamA.name,
      shortName: match.teamA.shortName,
      primaryColor: match.teamA.primaryColor,
    },
    teamB: {
      id: match.teamB.id,
      code: match.teamB.code,
      name: match.teamB.name,
      shortName: match.teamB.shortName,
      primaryColor: match.teamB.primaryColor,
    },
    innings: currentEditionInnings,
  };
}

export async function getMatchBallsSince(
  matchId: string,
  since: number,
  edition?: number,
): Promise<BallsSinceResponse> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, nextSeq: true, targetRuns: true },
  });

  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found`);
  }

  const rows = await prisma.delivery.findMany({
    where: {
      matchId,
      seq: { gt: since },
        ...(edition === undefined ? {} : { edition }),
    },
    orderBy: { seq: 'asc' },
    include: {
      batter: { select: { name: true } },
      bowler: { select: { name: true } },
      aiCommentary: { select: { content: true, status: true } },
      innings: { select: { targetRuns: true } },
    },
  });

  const balls = rows.map((row) =>
    mapDeliveryToEvent({
      matchId: row.matchId,
      edition: row.edition,
      seq: row.seq,
      inningsNumber: row.inningsNumber,
      overNumber: row.overNumber,
      ballInOver: row.ballInOver,
      overDisplay: row.overDisplay,
      isLegal: row.isLegal,
      batterId: row.batterId,
      bowlerId: row.bowlerId,
      batterRuns: row.batterRuns,
      extraType: row.extraType,
      extraRuns: row.extraRuns,
      totalRuns: row.totalRuns,
      isWicket: row.isWicket,
      dismissalType: row.dismissalType,
      inningsRunsAfter: row.inningsRunsAfter,
      inningsWicketsAfter: row.inningsWicketsAfter,
      inningsLegalBallsAfter: row.inningsLegalBallsAfter,
      createdAt: row.createdAt,
      targetRuns: row.innings.targetRuns ?? match.targetRuns,
      batterName: row.batter.name,
      bowlerName: row.bowler.name,
      commentary:
        row.aiCommentary?.status === 'COMPLETED' ? row.aiCommentary.content : null,
    }),
  );

  return {
    matchId: match.id,
    since,
    lastSeq: match.nextSeq,
    balls,
  };
}

/** Internal bounded replay page for WebSockets; the public since endpoint stays unchanged. */
export async function getMatchBallReplayBatch(
  matchId: string,
  since: number,
  take = 200,
): Promise<BallEventPayload[]> {
  const rows = await prisma.delivery.findMany({
    where: { matchId, seq: { gt: since } },
    orderBy: { seq: 'asc' },
    take: Math.max(1, Math.min(200, take)),
    include: {
      batter: { select: { name: true } },
      bowler: { select: { name: true } },
      aiCommentary: { select: { content: true, status: true } },
      innings: { select: { targetRuns: true } },
    },
  });

  return rows.map((row) => mapDeliveryToEvent({
    matchId: row.matchId,
    edition: row.edition,
    seq: row.seq,
    inningsNumber: row.inningsNumber,
    overNumber: row.overNumber,
    ballInOver: row.ballInOver,
    overDisplay: row.overDisplay,
    isLegal: row.isLegal,
    batterId: row.batterId,
    bowlerId: row.bowlerId,
    batterRuns: row.batterRuns,
    extraType: row.extraType,
    extraRuns: row.extraRuns,
    totalRuns: row.totalRuns,
    isWicket: row.isWicket,
    dismissalType: row.dismissalType,
    inningsRunsAfter: row.inningsRunsAfter,
    inningsWicketsAfter: row.inningsWicketsAfter,
    inningsLegalBallsAfter: row.inningsLegalBallsAfter,
    createdAt: row.createdAt,
    targetRuns: row.innings.targetRuns,
    batterName: row.batter.name,
    bowlerName: row.bowler.name,
    commentary: row.aiCommentary?.status === 'COMPLETED' ? row.aiCommentary.content : null,
  }));
}

interface LineupPlayer {
  id: string;
  name: string;
  role: PlayerRole;
  battingOrder: number;
  bowlingOrder: number | null;
}

function buildBattingLineup(players: LineupPlayer[]): string[] {
  const configured = players.filter((player) => player.battingOrder < 99);
  const lineup = configured.length >= 2 ? configured : [...players].sort((a, b) => {
    const roleOrder = (role: PlayerRole) => role === PlayerRole.BATTER || role === PlayerRole.WICKET_KEEPER ? 0 : role === PlayerRole.ALL_ROUNDER ? 1 : 2;
    return roleOrder(a.role) - roleOrder(b.role) || a.name.localeCompare(b.name);
  });
  return lineup.sort((a, b) => a.battingOrder - b.battingOrder).map((player) => player.id);
}

function buildBowlingLineup(players: LineupPlayer[]): string[] {
  const preferred = players.filter(
    (p) => p.role === PlayerRole.BOWLER || p.role === PlayerRole.ALL_ROUNDER,
  );
  const configured = preferred.filter((player) => player.bowlingOrder !== null);
  if (configured.length >= 2) {
    return configured.sort((a, b) => a.bowlingOrder! - b.bowlingOrder!).map((player) => player.id);
  }
  return preferred.sort((a, b) => a.battingOrder - b.battingOrder || a.name.localeCompare(b.name)).map((p) => p.id);
}

/**
 * Computes bowler-conceded runs in the current unfinished over so maiden overs
 * are tracked accurately across restarts and individual DB transactions.
 */
async function computeCurrentOverRunsConceded(
  tx: Prisma.TransactionClient,
  inningsId: string,
  legalBalls: number,
): Promise<number> {
  const currentOverNumber = Math.floor(legalBalls / 6);
  const ballsInOver = await tx.delivery.findMany({
    where: { inningsId, overNumber: currentOverNumber },
    select: { extraType: true, batterRuns: true, extraRuns: true },
  });

  let conceded = 0;
  for (const ball of ballsInOver) {
    if (ball.extraType === 'NONE') {
      conceded += ball.batterRuns;
    } else if (ball.extraType === 'WIDE') {
      conceded += ball.extraRuns;
    } else if (ball.extraType === 'NO_BALL') {
      conceded += 1 + ball.batterRuns;
    }
  }
  return conceded;
}

/**
 * Transitions a match from INNINGS_BREAK to innings 2, or from COMPLETED (if demo)
 * to a brand-new T20 edition while strictly preserving `nextSeq`.
 */
export async function advanceMatchLifecycle(
  matchId: string,
): Promise<MatchStateEventPayload | null> {
  const stateEvent = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE`;

    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        teamA: { include: { players: true } },
        teamB: { include: { players: true } },
        innings: {
          orderBy: [{ edition: 'desc' }, { inningsNumber: 'asc' }],
        },
      },
    });

    if (!match) {
      throw new NotFoundError(`Match "${matchId}" not found`);
    }

    if (match.status === MatchStatus.INNINGS_BREAK) {
      const inn1 = match.innings.find(
        (inn) => inn.edition === match.edition && inn.inningsNumber === 1,
      );
      if (!inn1 || match.targetRuns === null) {
        return null;
      }

      const battingTeamId = inn1.bowlingTeamId;
      const bowlingTeamId = inn1.battingTeamId;
      const battingPlayers =
        battingTeamId === match.teamAId ? match.teamA.players : match.teamB.players;
      const bowlingPlayers =
        bowlingTeamId === match.teamAId ? match.teamA.players : match.teamB.players;

      const battingLineup = buildBattingLineup(battingPlayers);
      const bowlingLineup = buildBowlingLineup(bowlingPlayers);

      const strikerId = battingLineup[0];
      const nonStrikerId = battingLineup[1];
      const openingBowlerId = bowlingLineup[0];
      if (!strikerId || !nonStrikerId || !openingBowlerId) {
        return null;
      }

      const inn2 = await tx.innings.create({
        data: {
          matchId: match.id,
          edition: match.edition,
          inningsNumber: 2,
          battingTeamId,
          bowlingTeamId,
          status: InningsStatus.ACTIVE,
          targetRuns: match.targetRuns,
          currentStrikerId: strikerId,
          currentNonStrikerId: nonStrikerId,
          currentBowlerId: openingBowlerId,
        },
      });

      await tx.battingStats.createMany({
        data: battingLineup.map((playerId, idx) => ({
          matchId: match.id,
          inningsId: inn2.id,
          playerId,
          battingOrder: idx + 1,
        })),
      });

      await tx.bowlingStats.create({
        data: {
          matchId: match.id,
          inningsId: inn2.id,
          playerId: openingBowlerId,
        },
      });

      await tx.match.update({
        where: { id: match.id },
        data: {
          status: MatchStatus.LIVE,
          currentInningsNumber: 2,
        },
      });

      return {
        type: 'match_state' as const,
        matchId: match.id,
        edition: match.edition,
        status: 'LIVE' as const,
        currentInningsNumber: 2 as const,
        targetRuns: match.targetRuns,
        resultSummary: null,
      };
    }

    if (match.status === MatchStatus.COMPLETED && match.isDemo) {
      const prevInn1 = match.innings.find(
        (inn) => inn.edition === match.edition && inn.inningsNumber === 1,
      );
      const battingTeamId = prevInn1 ? prevInn1.bowlingTeamId : match.teamAId;
      const bowlingTeamId = prevInn1 ? prevInn1.battingTeamId : match.teamBId;

      const battingPlayers =
        battingTeamId === match.teamAId ? match.teamA.players : match.teamB.players;
      const bowlingPlayers =
        bowlingTeamId === match.teamAId ? match.teamA.players : match.teamB.players;

      const battingLineup = buildBattingLineup(battingPlayers);
      const bowlingLineup = buildBowlingLineup(bowlingPlayers);

      const strikerId = battingLineup[0];
      const nonStrikerId = battingLineup[1];
      const openingBowlerId = bowlingLineup[0];
      if (!strikerId || !nonStrikerId || !openingBowlerId) {
        return null;
      }

      const nextEdition = match.edition + 1;

      const newInn1 = await tx.innings.create({
        data: {
          matchId: match.id,
          edition: nextEdition,
          inningsNumber: 1,
          battingTeamId,
          bowlingTeamId,
          status: InningsStatus.ACTIVE,
          currentStrikerId: strikerId,
          currentNonStrikerId: nonStrikerId,
          currentBowlerId: openingBowlerId,
        },
      });

      await tx.battingStats.createMany({
        data: battingLineup.map((playerId, idx) => ({
          matchId: match.id,
          inningsId: newInn1.id,
          playerId,
          battingOrder: idx + 1,
        })),
      });

      await tx.bowlingStats.create({
        data: {
          matchId: match.id,
          inningsId: newInn1.id,
          playerId: openingBowlerId,
        },
      });

      // Crucial: nextSeq is NEVER reset across continuous demo editions.
      await tx.match.update({
        where: { id: match.id },
        data: {
          edition: nextEdition,
          status: MatchStatus.LIVE,
          currentInningsNumber: 1,
          targetRuns: null,
          winnerTeamId: null,
          resultSummary: null,
          startedAt: new Date(),
          completedAt: null,
        },
      });

      return {
        type: 'match_state' as const,
        matchId: match.id,
        edition: nextEdition,
        status: 'LIVE' as const,
        currentInningsNumber: 1 as const,
        targetRuns: null,
        resultSummary: null,
      };
    }

    return null;
  });

  if (stateEvent) {
    matchEventBus.publish(stateEvent);
  }

  return stateEvent;
}

/**
 * Atomically applies a delivery using the pure Phase 4 cricket engine, persists
 * the delivery and updated scorecard to PostgreSQL under a row lock on `matches`,
 * and ONLY THEN publishes the event to the in-process event bus.
 */
export async function recordDelivery(
  matchId: string,
  deliveryInput: DeliveryInput,
): Promise<RecordDeliveryResult> {
  let txResult: {
    deliveryId: string;
    inningsId: string;
    ball: BallEventPayload;
    stateEvent: MatchStateEventPayload | null;
    leaderboardEvents: LeaderboardUpdateEventPayload[];
    matchStatus: MatchStatus;
    edition: number;
    events: TransitionEvent[];
  };

  try {
    // Rosters are immutable for a match. Load them before taking the match row lock;
    // the locked transaction only needs the current edition's mutable score state.
    const rosterMatch = await prisma.match.findUnique({
      where: { id: matchId },
      select: {
        teamAId: true,
        teamBId: true,
        teamA: { select: { id: true, code: true, players: true } },
        teamB: { select: { id: true, code: true, players: true } },
      },
    });
    if (!rosterMatch) throw new NotFoundError(`Match "${matchId}" not found`);

    txResult = await prisma.$transaction(async (tx) => {
      // Serialize concurrent writes to the same match without blocking other matches.
      await tx.$queryRaw`SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE`;

      const match = await tx.match.findUnique({
        where: { id: matchId },
        include: {
          teamA: { select: { code: true } },
          teamB: { select: { code: true } },
        },
      });

      if (!match) {
        throw new NotFoundError(`Match "${matchId}" not found`);
      }

      if (match.status !== MatchStatus.LIVE) {
        throw new ConflictError(
          `Cannot record delivery while match status is ${match.status}`,
          'MATCH_NOT_LIVE',
        );
      }

      if (match.teamAId !== rosterMatch.teamAId || match.teamBId !== rosterMatch.teamBId) {
        throw new ConflictError('Match teams changed while recording delivery', 'MATCH_TEAMS_CHANGED');
      }
      const activeInn = await tx.innings.findUnique({
        where: {
          matchId_edition_inningsNumber: {
            matchId: match.id,
            edition: match.edition,
            inningsNumber: match.currentInningsNumber,
          },
        },
        include: {
          battingStats: { orderBy: { battingOrder: 'asc' } },
          bowlingStats: true,
        },
      });

      if (!activeInn || activeInn.status !== InningsStatus.ACTIVE) {
        throw new ConflictError('No active innings available for this match', 'INNINGS_NOT_ACTIVE');
      }

      const playerNameMap = new Map<string, string>();
      for (const p of rosterMatch.teamA.players) playerNameMap.set(p.id, p.name);
      for (const p of rosterMatch.teamB.players) playerNameMap.set(p.id, p.name);

      const bowlingTeamPlayers =
        activeInn.bowlingTeamId === match.teamAId
          ? rosterMatch.teamA.players
          : rosterMatch.teamB.players;
      const battingTeamPlayers =
        activeInn.battingTeamId === match.teamAId
          ? rosterMatch.teamA.players
          : rosterMatch.teamB.players;

      const bowlingLineup = buildBowlingLineup(bowlingTeamPlayers);
      const battingLineup = buildBattingLineup(battingTeamPlayers);

      const batterStatsMap: Record<string, BatterStats> = {};
      for (const bs of activeInn.battingStats) {
        batterStatsMap[bs.playerId] = {
          playerId: bs.playerId,
          battingOrder: bs.battingOrder,
          runs: bs.runs,
          ballsFaced: bs.ballsFaced,
          fours: bs.fours,
          sixes: bs.sixes,
          isOut: bs.isOut,
          dismissalType: bs.dismissalType,
          bowlerId: bs.bowlerId,
          fielderId: bs.fielderId,
        };
      }

      const bowlerStatsMap: Record<string, BowlerStats> = {};
      for (const bw of activeInn.bowlingStats) {
        bowlerStatsMap[bw.playerId] = {
          playerId: bw.playerId,
          legalBalls: bw.legalBalls,
          maidens: bw.maidens,
          runsConceded: bw.runsConceded,
          wickets: bw.wickets,
          wides: bw.wides,
          noBalls: bw.noBalls,
        };
      }

      const currentOverRunsConceded = await computeCurrentOverRunsConceded(
        tx,
        activeInn.id,
        activeInn.legalBalls,
      );

      const strikerId = activeInn.currentStrikerId ?? battingLineup[0]!;
      const nonStrikerId = activeInn.currentNonStrikerId ?? battingLineup[1]!;
      const bowlerId = activeInn.currentBowlerId ?? bowlingLineup[0]!;

      const nextBatterIndex = Math.min(
        battingLineup.length,
        Math.max(2, activeInn.wickets + 2),
      );

      const inningsState: InningsState = {
        inningsNumber: (activeInn.inningsNumber === 2 ? 2 : 1) as 1 | 2,
        battingTeamId: activeInn.battingTeamId,
        bowlingTeamId: activeInn.bowlingTeamId,
        status: 'ACTIVE',
        runs: activeInn.runs,
        wickets: activeInn.wickets,
        legalBalls: activeInn.legalBalls,
        wides: activeInn.wides,
        noBalls: activeInn.noBalls,
        byes: activeInn.byes,
        legByes: activeInn.legByes,
        targetRuns: activeInn.targetRuns,
        currentStrikerId: strikerId,
        currentNonStrikerId: nonStrikerId,
        currentBowlerId: bowlerId,
        nextBatterIndex,
        battingLineup,
        bowlingLineup,
        batterStats: batterStatsMap,
        bowlerStats: bowlerStatsMap,
        currentOverRunsConceded,
        completedAtBall: null,
      };

      const engineMatchState: MatchState = {
        matchId: match.id,
        edition: match.edition,
        status: 'LIVE',
        teamAId: match.teamAId,
        teamBId: match.teamBId,
        currentInningsNumber: inningsState.inningsNumber,
        targetRuns: match.targetRuns,
        winnerTeamId: match.winnerTeamId,
        isTie: false,
        resultSummary: match.resultSummary,
        nextSeq: match.nextSeq,
        innings: {
          1: inningsState,
          2: inningsState.inningsNumber === 2 ? inningsState : null,
        },
      };

      const applied = applyDelivery(engineMatchState, deliveryInput);
      const nextInn =
        applied.match.currentInningsNumber === 2
          ? applied.match.innings[2]!
          : applied.match.innings[1];
      const d = applied.delivery;

      // Persist delivery row first
      const createdDelivery = await tx.delivery.create({
        data: {
          matchId: match.id,
          edition: d.edition,
          inningsId: activeInn.id,
          seq: d.seq,
          inningsNumber: d.inningsNumber,
          overNumber: d.overNumber,
          ballInOver: d.ballInOver,
          isLegal: d.isLegal,
          batterId: d.batterId,
          nonStrikerId: d.nonStrikerId,
          bowlerId: d.bowlerId,
          batterRuns: d.batterRuns,
          extraType: d.extraType,
          extraRuns: d.extraRuns,
          totalRuns: d.totalRuns,
          isWicket: d.isWicket,
          dismissalType: d.dismissalType,
          dismissedPlayerId: d.dismissedPlayerId,
          fielderId: d.fielderId,
          inningsRunsAfter: d.inningsRunsAfter,
          inningsWicketsAfter: d.inningsWicketsAfter,
          inningsLegalBallsAfter: d.inningsLegalBallsAfter,
          overDisplay: d.overDisplay,
        },
      });

      // Persist innings state
      await tx.innings.update({
        where: { id: activeInn.id },
        data: {
          status: nextInn.status === 'COMPLETED' ? InningsStatus.COMPLETED : InningsStatus.ACTIVE,
          runs: nextInn.runs,
          wickets: nextInn.wickets,
          legalBalls: nextInn.legalBalls,
          wides: nextInn.wides,
          noBalls: nextInn.noBalls,
          byes: nextInn.byes,
          legByes: nextInn.legByes,
          currentStrikerId: nextInn.currentStrikerId,
          currentNonStrikerId: nextInn.currentNonStrikerId,
          currentBowlerId: nextInn.currentBowlerId,
          completedAt: nextInn.status === 'COMPLETED' ? new Date() : null,
        },
      });

      // Update affected batters
      const affectedBatters = new Set<string>([d.batterId]);
      if (d.dismissedPlayerId) {
        affectedBatters.add(d.dismissedPlayerId);
      }

      for (const playerId of affectedBatters) {
        const bs = nextInn.batterStats[playerId];
        if (!bs) continue;
        const dismissalText =
          bs.isOut && bs.dismissalType
            ? buildDismissalText(
                bs.dismissalType,
                playerNameMap.get(d.bowlerId) ?? 'Bowler',
                bs.fielderId ? playerNameMap.get(bs.fielderId) : null,
              )
            : null;

        await tx.battingStats.upsert({
          where: { inningsId_playerId: { inningsId: activeInn.id, playerId } },
          update: {
            runs: bs.runs,
            ballsFaced: bs.ballsFaced,
            fours: bs.fours,
            sixes: bs.sixes,
            isOut: bs.isOut,
            dismissalType: bs.dismissalType,
            dismissalText,
            bowlerId: bs.bowlerId,
            fielderId: bs.fielderId,
          },
          create: {
            matchId: match.id,
            inningsId: activeInn.id,
            playerId,
            battingOrder: bs.battingOrder,
            runs: bs.runs,
            ballsFaced: bs.ballsFaced,
            fours: bs.fours,
            sixes: bs.sixes,
            isOut: bs.isOut,
            dismissalType: bs.dismissalType,
            dismissalText,
            bowlerId: bs.bowlerId,
            fielderId: bs.fielderId,
          },
        });
      }

      // Update bowler who delivered this ball
      const currentBowlerStats = nextInn.bowlerStats[d.bowlerId];
      if (currentBowlerStats) {
        await tx.bowlingStats.upsert({
          where: { inningsId_playerId: { inningsId: activeInn.id, playerId: d.bowlerId } },
          update: {
            legalBalls: currentBowlerStats.legalBalls,
            maidens: currentBowlerStats.maidens,
            runsConceded: currentBowlerStats.runsConceded,
            wickets: currentBowlerStats.wickets,
            wides: currentBowlerStats.wides,
            noBalls: currentBowlerStats.noBalls,
          },
          create: {
            matchId: match.id,
            inningsId: activeInn.id,
            playerId: d.bowlerId,
            legalBalls: currentBowlerStats.legalBalls,
            maidens: currentBowlerStats.maidens,
            runsConceded: currentBowlerStats.runsConceded,
            wickets: currentBowlerStats.wickets,
            wides: currentBowlerStats.wides,
            noBalls: currentBowlerStats.noBalls,
          },
        });
      }

      // Ensure next bowler row exists after over rotation
      if (nextInn.currentBowlerId !== d.bowlerId) {
        await tx.bowlingStats.upsert({
          where: {
            inningsId_playerId: { inningsId: activeInn.id, playerId: nextInn.currentBowlerId },
          },
          update: {},
          create: {
            matchId: match.id,
            inningsId: activeInn.id,
            playerId: nextInn.currentBowlerId,
          },
        });
      }

      // Replace raw team IDs in resultSummary with human-readable team codes
      let readableResultSummary = applied.match.resultSummary;
      if (readableResultSummary) {
        readableResultSummary = readableResultSummary
          .replace(match.teamAId, match.teamA.code)
          .replace(match.teamBId, match.teamB.code);
      }

      const nextStatus = applied.match.status as MatchStatus;
      await tx.match.update({
        where: { id: match.id },
        data: {
          nextSeq: d.seq,
          status: nextStatus,
          targetRuns: applied.match.targetRuns,
          winnerTeamId: applied.match.winnerTeamId,
          resultSummary: readableResultSummary,
          completedAt: nextStatus === MatchStatus.COMPLETED ? new Date() : null,
        },
      });

      const ballEvent = mapDeliveryToEvent({
        matchId: match.id,
        edition: d.edition,
        seq: d.seq,
        inningsNumber: d.inningsNumber,
        overNumber: d.overNumber,
        ballInOver: d.ballInOver,
        overDisplay: d.overDisplay,
        isLegal: d.isLegal,
        batterId: d.batterId,
        bowlerId: d.bowlerId,
        batterRuns: d.batterRuns,
        extraType: d.extraType,
        extraRuns: d.extraRuns,
        totalRuns: d.totalRuns,
        isWicket: d.isWicket,
        dismissalType: d.dismissalType,
        inningsRunsAfter: d.inningsRunsAfter,
        inningsWicketsAfter: d.inningsWicketsAfter,
        inningsLegalBallsAfter: d.inningsLegalBallsAfter,
        createdAt: createdDelivery.createdAt,
        targetRuns: applied.match.targetRuns,
        batterName: playerNameMap.get(d.batterId) ?? d.batterId,
        bowlerName: playerNameMap.get(d.bowlerId) ?? d.bowlerId,
      });

      const stateEvent: MatchStateEventPayload | null =
        nextStatus !== MatchStatus.LIVE
          ? {
              type: 'match_state',
              matchId: match.id,
              edition: d.edition,
              status: nextStatus,
              currentInningsNumber: d.inningsNumber,
              targetRuns: applied.match.targetRuns,
              resultSummary: readableResultSummary,
            }
          : null;

      const leaderboardEvents: LeaderboardUpdateEventPayload[] = [];
      const oversToSettle = new Set<number>();
      for (const evt of applied.events) {
        if (evt.type === 'OVER_COMPLETED') {
          oversToSettle.add(evt.completedOver);
        } else if (evt.type === 'INNINGS_COMPLETED') {
          // Settle a partial final over if innings ended mid-over (e.g. all out or chase complete).
          oversToSettle.add(d.overNumber);
        }
      }

      for (const overNumber of oversToSettle) {
        const settled = await settleOverPredictionsTx(tx, {
          matchId: match.id,
          edition: d.edition,
          inningsId: activeInn.id,
          inningsNumber: d.inningsNumber,
          overNumber,
        });
        if (settled.settledCount > 0) {
          leaderboardEvents.push({
            type: 'leaderboard_update',
            matchId: match.id,
            edition: d.edition,
            inningsNumber: d.inningsNumber,
            settledOver: overNumber,
          });
        }
      }

      return {
        deliveryId: createdDelivery.id,
        inningsId: activeInn.id,
        ball: ballEvent,
        stateEvent,
        leaderboardEvents,
        matchStatus: nextStatus,
        edition: d.edition,
        events: applied.events,
      };
    });
  } catch (err) {
    if (err instanceof ScoringRuleError) {
      throw new BadRequestError(err.message, { ruleCode: err.code });
    }
    throw err;
  }

  // Persist-before-broadcast: events are emitted strictly after transaction commit.
  matchEventBus.publish(txResult.ball);
  if (txResult.stateEvent) {
    matchEventBus.publish(txResult.stateEvent);
  }
  for (const lbEvent of txResult.leaderboardEvents) {
    matchEventBus.publish(lbEvent);
  }

  // Async non-blocking AI jobs: never block delivery persistence or WS broadcast.
  enqueueBallCommentary(txResult.deliveryId, txResult.ball);
  if (txResult.events.some((evt) => evt.type === 'INNINGS_COMPLETED')) {
    enqueueInningsSummary(txResult.ball.matchId, txResult.inningsId);
  }

  return {
    ball: txResult.ball,
    matchStatus: txResult.matchStatus,
    edition: txResult.edition,
    events: txResult.events,
  };
}
