import {
  BALLS_PER_OVER,
  MAX_WICKETS,
  ScoringRuleError,
  T20_MAX_LEGAL_BALLS,
} from './types.js';
import type {
  ApplyDeliveryResult,
  BatterStats,
  BowlerStats,
  DeliveryInput,
  InningsState,
  MatchSetupInput,
  MatchState,
  RecordedDelivery,
  TransitionEvent,
} from './types.js';
import {
  calculateRequiredRunRate,
  calculateRunRate,
  formatOvers,
  isBowlerCreditedWicket,
  isLegalDelivery,
  validateAndNormalizeDelivery,
} from './calculations.js';

function createInitialBatterStats(playerId: string, battingOrder: number): BatterStats {
  return {
    playerId,
    battingOrder,
    runs: 0,
    ballsFaced: 0,
    fours: 0,
    sixes: 0,
    isOut: false,
    dismissalType: null,
    bowlerId: null,
    fielderId: null,
  };
}

function createInitialBowlerStats(playerId: string): BowlerStats {
  return {
    playerId,
    legalBalls: 0,
    maidens: 0,
    runsConceded: 0,
    wickets: 0,
    wides: 0,
    noBalls: 0,
  };
}

function createInningsState(params: {
  inningsNumber: 1 | 2;
  battingTeamId: string;
  bowlingTeamId: string;
  battingLineup: string[];
  bowlingLineup: string[];
  openingBowlerId?: string;
  targetRuns: number | null;
}): InningsState {
  if (params.battingLineup.length < 2) {
    throw new ScoringRuleError('INVALID_LINEUP', 'Batting lineup must have at least 2 players');
  }
  if (params.bowlingLineup.length < 1) {
    throw new ScoringRuleError('INVALID_LINEUP', 'Bowling lineup must have at least 1 player');
  }

  const strikerId = params.battingLineup[0]!;
  const nonStrikerId = params.battingLineup[1]!;
  const openingBowlerId =
    params.openingBowlerId ?? params.bowlingLineup[params.bowlingLineup.length - 1]!;

  const batterStats: Record<string, BatterStats> = {};
  for (const [idx, playerId] of params.battingLineup.entries()) {
    batterStats[playerId] = createInitialBatterStats(playerId, idx + 1);
  }

  const bowlerStats: Record<string, BowlerStats> = {
    [openingBowlerId]: createInitialBowlerStats(openingBowlerId),
  };

  return {
    inningsNumber: params.inningsNumber,
    battingTeamId: params.battingTeamId,
    bowlingTeamId: params.bowlingTeamId,
    status: 'ACTIVE',
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    targetRuns: params.targetRuns,
    currentStrikerId: strikerId,
    currentNonStrikerId: nonStrikerId,
    currentBowlerId: openingBowlerId,
    nextBatterIndex: 2,
    battingLineup: [...params.battingLineup],
    bowlingLineup: [...params.bowlingLineup],
    batterStats,
    bowlerStats,
    currentOverRunsConceded: 0,
    completedAtBall: null,
  };
}

function cloneInnings(innings: InningsState): InningsState {
  const batterStats: Record<string, BatterStats> = {};
  for (const [id, stats] of Object.entries(innings.batterStats)) {
    batterStats[id] = { ...stats };
  }

  const bowlerStats: Record<string, BowlerStats> = {};
  for (const [id, stats] of Object.entries(innings.bowlerStats)) {
    bowlerStats[id] = { ...stats };
  }

  return {
    ...innings,
    battingLineup: [...innings.battingLineup],
    bowlingLineup: [...innings.bowlingLineup],
    batterStats,
    bowlerStats,
  };
}

function selectNextBowler(innings: InningsState, explicitNextBowlerId?: string): string {
  if (explicitNextBowlerId) {
    return explicitNextBowlerId;
  }

  if (innings.bowlingLineup.length === 1) {
    return innings.currentBowlerId;
  }

  const currentIdx = innings.bowlingLineup.indexOf(innings.currentBowlerId);
  for (let offset = 1; offset <= innings.bowlingLineup.length; offset += 1) {
    const candidate = innings.bowlingLineup[(currentIdx + offset) % innings.bowlingLineup.length]!;
    if (candidate !== innings.currentBowlerId) {
      return candidate;
    }
  }
  return innings.currentBowlerId;
}

export function createMatchState(setup: MatchSetupInput): MatchState {
  const innings1 = createInningsState({
    inningsNumber: 1,
    battingTeamId: setup.battingFirstTeamId,
    bowlingTeamId: setup.bowlingFirstTeamId,
    battingLineup: setup.battingFirstLineup,
    bowlingLineup: setup.bowlingFirstLineup,
    openingBowlerId: setup.openingBowlerId,
    targetRuns: null,
  });

  return {
    matchId: setup.matchId,
    edition: setup.edition ?? 1,
    status: 'LIVE',
    teamAId: setup.teamAId,
    teamBId: setup.teamBId,
    currentInningsNumber: 1,
    targetRuns: null,
    winnerTeamId: null,
    isTie: false,
    resultSummary: null,
    nextSeq: setup.initialNextSeq ?? 0,
    innings: {
      1: innings1,
      2: null,
    },
  };
}

export function startSecondInnings(
  match: MatchState,
  openingBowlerId?: string,
): MatchState {
  if (match.status !== 'INNINGS_BREAK' || match.targetRuns === null) {
    throw new ScoringRuleError(
      'INVALID_STATE',
      'Second innings can only start when match is in INNINGS_BREAK',
    );
  }

  const inn1 = match.innings[1];
  const inn2 = createInningsState({
    inningsNumber: 2,
    battingTeamId: inn1.bowlingTeamId,
    bowlingTeamId: inn1.battingTeamId,
    battingLineup: inn1.bowlingLineup,
    bowlingLineup: inn1.battingLineup,
    openingBowlerId,
    targetRuns: match.targetRuns,
  });

  return {
    ...match,
    status: 'LIVE',
    currentInningsNumber: 2,
    innings: {
      1: cloneInnings(inn1),
      2: inn2,
    },
  };
}

/**
 * Starts a fresh T20 match edition for the continuous `demo` match lifecycle.
 * Crucially preserves `nextSeq` so reconnecting clients never see reset sequence numbers.
 */
export function startNextDemoEdition(
  match: MatchState,
  swapBattingOrder = true,
): MatchState {
  const prevInn1 = match.innings[1];
  const battingFirstTeamId = swapBattingOrder ? prevInn1.bowlingTeamId : prevInn1.battingTeamId;
  const bowlingFirstTeamId = swapBattingOrder ? prevInn1.battingTeamId : prevInn1.bowlingTeamId;
  const battingFirstLineup = swapBattingOrder ? prevInn1.bowlingLineup : prevInn1.battingLineup;
  const bowlingFirstLineup = swapBattingOrder ? prevInn1.battingLineup : prevInn1.bowlingLineup;

  return createMatchState({
    matchId: match.matchId,
    teamAId: match.teamAId,
    teamBId: match.teamBId,
    battingFirstTeamId,
    bowlingFirstTeamId,
    battingFirstLineup,
    bowlingFirstLineup,
    edition: match.edition + 1,
    initialNextSeq: match.nextSeq,
  });
}

export function applyDelivery(match: MatchState, rawInput: DeliveryInput): ApplyDeliveryResult {
  if (match.status !== 'LIVE') {
    throw new ScoringRuleError(
      'MATCH_NOT_LIVE',
      `Cannot record delivery when match status is ${match.status}`,
    );
  }

  const activeInningsRef =
    match.currentInningsNumber === 1 ? match.innings[1] : match.innings[2];

  if (!activeInningsRef || activeInningsRef.status !== 'ACTIVE') {
    throw new ScoringRuleError('INNINGS_NOT_ACTIVE', 'Current innings is not active');
  }

  const innings = cloneInnings(activeInningsRef);
  const input = validateAndNormalizeDelivery(innings, rawInput);
  const isLegal = isLegalDelivery(input.extraType);

  // Record delivery position before incrementing legalBalls
  const overNumber = Math.floor(innings.legalBalls / BALLS_PER_OVER);
  const ballInOver = (innings.legalBalls % BALLS_PER_OVER) + 1;

  const strikerId = innings.currentStrikerId;
  const nonStrikerId = innings.currentNonStrikerId;
  const bowlerId = innings.currentBowlerId;

  const strikerStats = innings.batterStats[strikerId];
  if (!strikerStats) {
    throw new ScoringRuleError('MISSING_BATTER', `Batter ${strikerId} not found in batting lineup`);
  }

  if (!innings.bowlerStats[bowlerId]) {
    innings.bowlerStats[bowlerId] = createInitialBowlerStats(bowlerId);
  }
  const bowlerStats = innings.bowlerStats[bowlerId]!;

  const totalRuns = input.batterRuns + input.extraRuns;

  // Update team totals & extras breakdown
  innings.runs += totalRuns;
  if (input.extraType === 'WIDE') {
    innings.wides += input.extraRuns;
  } else if (input.extraType === 'NO_BALL') {
    innings.noBalls += input.extraRuns;
  } else if (input.extraType === 'BYE') {
    innings.byes += input.extraRuns;
  } else if (input.extraType === 'LEG_BYE') {
    innings.legByes += input.extraRuns;
  }

  // Update batter stats (byes, leg-byes, wides never credit batter runs)
  strikerStats.runs += input.batterRuns;
  if (input.batterRuns === 4) {
    strikerStats.fours += 1;
  } else if (input.batterRuns === 6) {
    strikerStats.sixes += 1;
  }
  // Batter faces the ball on legal deliveries and no-balls, NOT on wides.
  if (input.extraType !== 'WIDE') {
    strikerStats.ballsFaced += 1;
  }

  // Update bowler stats (byes & leg-byes are NOT charged to the bowler)
  let bowlerRunsThisBall = 0;
  if (input.extraType === 'NONE') {
    bowlerRunsThisBall = input.batterRuns;
  } else if (input.extraType === 'WIDE') {
    bowlerRunsThisBall = input.extraRuns;
    bowlerStats.wides += 1;
  } else if (input.extraType === 'NO_BALL') {
    // Penalty (1) + runs off the bat. Additional bye/leg-bye extras beyond 1 are not charged.
    bowlerRunsThisBall = 1 + input.batterRuns;
    bowlerStats.noBalls += 1;
  }
  bowlerStats.runsConceded += bowlerRunsThisBall;
  innings.currentOverRunsConceded += bowlerRunsThisBall;

  // Legal ball count
  if (isLegal) {
    innings.legalBalls += 1;
    bowlerStats.legalBalls += 1;
  }

  // Wicket handling
  if (input.isWicket && input.dismissedPlayerId) {
    innings.wickets += 1;
    const dismissedStats = innings.batterStats[input.dismissedPlayerId];
    if (dismissedStats) {
      dismissedStats.isOut = true;
      dismissedStats.dismissalType = input.dismissalType;
      dismissedStats.bowlerId = isBowlerCreditedWicket(input.dismissalType) ? bowlerId : null;
      dismissedStats.fielderId = input.fielderId;
    }

    if (isBowlerCreditedWicket(input.dismissalType)) {
      bowlerStats.wickets += 1;
    }
  }

  const events: TransitionEvent[] = [];
  const nextSeq = match.nextSeq + 1;
  const overDisplay = formatOvers(innings.legalBalls);

  // Determine runs crossed between the wickets (excludes automatic 1-run wide/no-ball penalty)
  const penaltyRuns =
    input.extraType === 'WIDE' || input.extraType === 'NO_BALL' ? 1 : 0;
  const completedRunningExtras = Math.max(0, input.extraRuns - penaltyRuns);
  const runsForStrikeRotation = input.batterRuns + completedRunningExtras;

  // Swap strike on odd runs crossed
  if (runsForStrikeRotation % 2 === 1) {
    const temp = innings.currentStrikerId;
    innings.currentStrikerId = innings.currentNonStrikerId;
    innings.currentNonStrikerId = temp;
  }

  // Bring in new batter if wicket fell and team is not all out
  if (input.isWicket && input.dismissedPlayerId && innings.wickets < MAX_WICKETS) {
    const incomingBatterId = innings.battingLineup[innings.nextBatterIndex];
    if (incomingBatterId) {
      innings.nextBatterIndex += 1;
      if (innings.currentStrikerId === input.dismissedPlayerId) {
        innings.currentStrikerId = incomingBatterId;
      } else if (innings.currentNonStrikerId === input.dismissedPlayerId) {
        innings.currentNonStrikerId = incomingBatterId;
      }
    }
  }

  // End-of-over check
  const completedOverNow = isLegal && innings.legalBalls % BALLS_PER_OVER === 0;
  if (completedOverNow) {
    const isMaiden = innings.currentOverRunsConceded === 0;
    if (isMaiden) {
      bowlerStats.maidens += 1;
    }
    const completedOverNumber = Math.floor(innings.legalBalls / BALLS_PER_OVER) - 1;
    events.push({
      type: 'OVER_COMPLETED',
      inningsNumber: innings.inningsNumber,
      completedOver: completedOverNumber,
      isMaiden,
    });

    innings.currentOverRunsConceded = 0;

    // Swap strike at end of over
    const temp = innings.currentStrikerId;
    innings.currentStrikerId = innings.currentNonStrikerId;
    innings.currentNonStrikerId = temp;

    // Rotate bowler if innings is still ongoing
    if (innings.legalBalls < T20_MAX_LEGAL_BALLS && innings.wickets < MAX_WICKETS) {
      const nextBowlerId = selectNextBowler(innings, input.nextBowlerId);
      innings.currentBowlerId = nextBowlerId;
      if (!innings.bowlerStats[nextBowlerId]) {
        innings.bowlerStats[nextBowlerId] = createInitialBowlerStats(nextBowlerId);
      }
    }
  }

  const nextMatch: MatchState = {
    ...match,
    nextSeq,
    innings: {
      1: innings.inningsNumber === 1 ? innings : cloneInnings(match.innings[1]),
      2:
        innings.inningsNumber === 2
          ? innings
          : match.innings[2]
            ? cloneInnings(match.innings[2])
            : null,
    },
  };

  // Innings completion & match result evaluation
  if (innings.inningsNumber === 1) {
    const inningsEnded =
      innings.legalBalls >= T20_MAX_LEGAL_BALLS || innings.wickets >= MAX_WICKETS;

    if (inningsEnded) {
      innings.status = 'COMPLETED';
      innings.completedAtBall = innings.legalBalls;
      const targetRuns = innings.runs + 1;
      nextMatch.targetRuns = targetRuns;
      nextMatch.status = 'INNINGS_BREAK';

      events.push({
        type: 'INNINGS_COMPLETED',
        inningsNumber: 1,
        runs: innings.runs,
        wickets: innings.wickets,
        overs: overDisplay,
        targetRuns,
      });
    }
  } else {
    const targetRuns = nextMatch.targetRuns ?? innings.targetRuns ?? 1;
    const chased = innings.runs >= targetRuns;
    const allOut = innings.wickets >= MAX_WICKETS;
    const oversDone = innings.legalBalls >= T20_MAX_LEGAL_BALLS;

    if (chased || allOut || oversDone) {
      innings.status = 'COMPLETED';
      innings.completedAtBall = innings.legalBalls;
      nextMatch.status = 'COMPLETED';

      events.push({
        type: 'INNINGS_COMPLETED',
        inningsNumber: 2,
        runs: innings.runs,
        wickets: innings.wickets,
        overs: overDisplay,
        targetRuns,
      });

      const firstInningsRuns = targetRuns - 1;

      if (chased) {
        const wicketsRemaining = MAX_WICKETS - innings.wickets;
        nextMatch.winnerTeamId = innings.battingTeamId;
        nextMatch.isTie = false;
        nextMatch.resultSummary = `${innings.battingTeamId} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`;
      } else if (innings.runs === firstInningsRuns) {
        nextMatch.winnerTeamId = null;
        nextMatch.isTie = true;
        nextMatch.resultSummary = 'Match tied';
      } else {
        const marginRuns = firstInningsRuns - innings.runs;
        nextMatch.winnerTeamId = innings.bowlingTeamId;
        nextMatch.isTie = false;
        nextMatch.resultSummary = `${innings.bowlingTeamId} won by ${marginRuns} run${marginRuns === 1 ? '' : 's'}`;
      }

      events.push({
        type: 'MATCH_COMPLETED',
        winnerTeamId: nextMatch.winnerTeamId,
        isTie: nextMatch.isTie,
        resultSummary: nextMatch.resultSummary,
      });
    }
  }

  const delivery: RecordedDelivery = {
    matchId: nextMatch.matchId,
    edition: nextMatch.edition,
    seq: nextSeq,
    inningsNumber: innings.inningsNumber,
    overNumber,
    ballInOver,
    overDisplay,
    isLegal,
    batterId: strikerId,
    nonStrikerId,
    bowlerId,
    batterRuns: input.batterRuns,
    extraType: input.extraType,
    extraRuns: input.extraRuns,
    totalRuns,
    isWicket: input.isWicket,
    dismissalType: input.dismissalType,
    dismissedPlayerId: input.dismissedPlayerId,
    fielderId: input.fielderId,
    inningsRunsAfter: innings.runs,
    inningsWicketsAfter: innings.wickets,
    inningsLegalBallsAfter: innings.legalBalls,
    crrAfter: calculateRunRate(innings.runs, innings.legalBalls),
    rrrAfter: calculateRequiredRunRate(
      innings.inningsNumber === 2 ? nextMatch.targetRuns : null,
      innings.runs,
      innings.legalBalls,
    ),
  };

  return {
    match: nextMatch,
    delivery,
    events,
  };
}
