import {
  BALLS_PER_OVER,
  MAX_WICKETS,
  T20_MAX_LEGAL_BALLS,
} from './types.js';
import type {
  DeliveryInput,
  DismissalType,
  ExtraType,
  InningsState,
} from './types.js';
import { ScoringRuleError } from './types.js';

export function isLegalDelivery(extraType: ExtraType): boolean {
  return extraType !== 'WIDE' && extraType !== 'NO_BALL';
}

export function isBowlerCreditedWicket(dismissalType: DismissalType): boolean {
  return (
    dismissalType === 'BOWLED' ||
    dismissalType === 'CAUGHT' ||
    dismissalType === 'LBW' ||
    dismissalType === 'STUMPED' ||
    dismissalType === 'HIT_WICKET'
  );
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / BALLS_PER_OVER);
  const ballsInCurrentOver = safeBalls % BALLS_PER_OVER;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function roundToTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return roundToTwo((runs * BALLS_PER_OVER) / legalBalls);
}

export function calculateRequiredRunRate(
  targetRuns: number | null,
  runs: number,
  legalBalls: number,
  maxLegalBalls = T20_MAX_LEGAL_BALLS,
): number | null {
  if (targetRuns === null) {
    return null;
  }
  const runsNeeded = targetRuns - runs;
  if (runsNeeded <= 0) {
    return 0;
  }
  const ballsRemaining = maxLegalBalls - legalBalls;
  if (ballsRemaining <= 0) {
    return null;
  }
  return roundToTwo((runsNeeded * BALLS_PER_OVER) / ballsRemaining);
}

export function calculateStrikeRate(runs: number, ballsFaced: number): number {
  if (ballsFaced <= 0) {
    return 0;
  }
  return roundToTwo((runs * 100) / ballsFaced);
}

export function calculateEconomyRate(runsConceded: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return roundToTwo((runsConceded * BALLS_PER_OVER) / legalBalls);
}

export interface NormalizedDeliveryInput {
  batterRuns: number;
  extraType: ExtraType;
  extraRuns: number;
  isWicket: boolean;
  dismissalType: DismissalType;
  dismissedPlayerId: string | null;
  fielderId: string | null;
  nextBowlerId?: string;
}

export function validateAndNormalizeDelivery(
  innings: InningsState,
  input: DeliveryInput,
): NormalizedDeliveryInput {
  const extraType: ExtraType = input.extraType ?? 'NONE';
  const batterRuns = input.batterRuns ?? 0;

  if (!Number.isInteger(batterRuns) || batterRuns < 0 || batterRuns > 6) {
    throw new ScoringRuleError('INVALID_BATTER_RUNS', 'batterRuns must be an integer between 0 and 6');
  }

  let extraRuns = input.extraRuns;
  if (extraRuns === undefined) {
    if (extraType === 'WIDE' || extraType === 'NO_BALL') {
      extraRuns = 1;
    } else if (extraType === 'NONE') {
      extraRuns = 0;
    } else {
      throw new ScoringRuleError(
        'INVALID_EXTRA_RUNS',
        `extraRuns must be provided and >= 1 for ${extraType}`,
      );
    }
  }

  if (!Number.isInteger(extraRuns) || extraRuns < 0) {
    throw new ScoringRuleError('INVALID_EXTRA_RUNS', 'extraRuns must be a non-negative integer');
  }

  if (extraType === 'NONE' && extraRuns !== 0) {
    throw new ScoringRuleError('INVALID_EXTRA_RUNS', 'extraRuns must be 0 when extraType is NONE');
  }

  if (extraType === 'WIDE') {
    if (batterRuns !== 0) {
      throw new ScoringRuleError('INVALID_WIDE', 'batterRuns must be 0 on a WIDE delivery');
    }
    if (extraRuns < 1) {
      throw new ScoringRuleError('INVALID_WIDE', 'WIDE deliveries require extraRuns >= 1');
    }
  }

  if (extraType === 'NO_BALL' && extraRuns < 1) {
    throw new ScoringRuleError('INVALID_NO_BALL', 'NO_BALL deliveries require extraRuns >= 1');
  }

  if (extraType === 'BYE' || extraType === 'LEG_BYE') {
    if (batterRuns !== 0) {
      throw new ScoringRuleError(
        'INVALID_BYE',
        `batterRuns must be 0 on a ${extraType} delivery; credit runs in extraRuns`,
      );
    }
    if (extraRuns < 1) {
      throw new ScoringRuleError('INVALID_BYE', `${extraType} deliveries require extraRuns >= 1`);
    }
  }

  const isWicket = Boolean(input.isWicket);
  const dismissalType: DismissalType = input.dismissalType ?? 'NONE';

  if (!isWicket) {
    if (dismissalType !== 'NONE') {
      throw new ScoringRuleError(
        'INVALID_DISMISSAL',
        'dismissalType must be NONE when isWicket is false',
      );
    }
    return {
      batterRuns,
      extraType,
      extraRuns,
      isWicket: false,
      dismissalType: 'NONE',
      dismissedPlayerId: null,
      fielderId: null,
      nextBowlerId: input.nextBowlerId,
    };
  }

  if (innings.wickets >= MAX_WICKETS) {
    throw new ScoringRuleError('INNINGS_ALL_OUT', 'Cannot record wicket when innings is already all out');
  }

  if (dismissalType === 'NONE') {
    throw new ScoringRuleError(
      'INVALID_DISMISSAL',
      'A valid dismissalType is required when isWicket is true',
    );
  }

  // Dismissal restrictions on WIDE deliveries
  if (extraType === 'WIDE') {
    if (
      dismissalType !== 'STUMPED' &&
      dismissalType !== 'HIT_WICKET' &&
      dismissalType !== 'RUN_OUT'
    ) {
      throw new ScoringRuleError(
        'INVALID_WIDE_DISMISSAL',
        `Dismissal type ${dismissalType} is not allowed on a WIDE delivery`,
      );
    }
  }

  // Dismissal restrictions on NO_BALL deliveries
  if (extraType === 'NO_BALL' && dismissalType !== 'RUN_OUT') {
    throw new ScoringRuleError(
      'INVALID_NO_BALL_DISMISSAL',
      `Only RUN_OUT is allowed on a NO_BALL delivery (received ${dismissalType})`,
    );
  }

  const dismissedPlayerId = input.dismissedPlayerId ?? innings.currentStrikerId;
  if (
    dismissedPlayerId !== innings.currentStrikerId &&
    dismissedPlayerId !== innings.currentNonStrikerId
  ) {
    throw new ScoringRuleError(
      'INVALID_DISMISSED_PLAYER',
      'Dismissed player must be either the striker or the non-striker',
    );
  }

  if (dismissalType !== 'RUN_OUT' && dismissedPlayerId !== innings.currentStrikerId) {
    throw new ScoringRuleError(
      'INVALID_DISMISSED_PLAYER',
      `Only the striker can be dismissed via ${dismissalType}`,
    );
  }

  return {
    batterRuns,
    extraType,
    extraRuns,
    isWicket: true,
    dismissalType,
    dismissedPlayerId,
    fielderId: input.fielderId ?? null,
    nextBowlerId: input.nextBowlerId,
  };
}
