export type ExtraType = 'NONE' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';

export type DismissalType =
  | 'NONE'
  | 'BOWLED'
  | 'CAUGHT'
  | 'LBW'
  | 'RUN_OUT'
  | 'STUMPED'
  | 'HIT_WICKET';

export type MatchStatus = 'SCHEDULED' | 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED';
export type InningsStatus = 'ACTIVE' | 'COMPLETED';

export const T20_MAX_OVERS = 20;
export const BALLS_PER_OVER = 6;
export const T20_MAX_LEGAL_BALLS = T20_MAX_OVERS * BALLS_PER_OVER;
export const MAX_WICKETS = 10;

export interface BatterStats {
  playerId: string;
  battingOrder: number;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissalType: DismissalType | null;
  bowlerId: string | null;
  fielderId: string | null;
}

export interface BowlerStats {
  playerId: string;
  legalBalls: number;
  maidens: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export interface InningsState {
  inningsNumber: 1 | 2;
  battingTeamId: string;
  bowlingTeamId: string;
  status: InningsStatus;
  runs: number;
  wickets: number;
  legalBalls: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  targetRuns: number | null;
  currentStrikerId: string;
  currentNonStrikerId: string;
  currentBowlerId: string;
  nextBatterIndex: number;
  battingLineup: string[];
  bowlingLineup: string[];
  batterStats: Record<string, BatterStats>;
  bowlerStats: Record<string, BowlerStats>;
  /** Tracks bowler-conceded runs in the current over to detect maidens accurately. */
  currentOverRunsConceded: number;
  completedAtBall: number | null;
}

export interface MatchState {
  matchId: string;
  edition: number;
  status: MatchStatus;
  teamAId: string;
  teamBId: string;
  currentInningsNumber: 1 | 2;
  targetRuns: number | null;
  winnerTeamId: string | null;
  isTie: boolean;
  resultSummary: string | null;
  /** Strictly increasing per-match ball counter. Never resets across demo editions. */
  nextSeq: number;
  innings: {
    1: InningsState;
    2: InningsState | null;
  };
}

export interface DeliveryInput {
  /** Runs scored off the bat (0-6). Must be 0 for WIDE, BYE, LEG_BYE. */
  batterRuns?: number;
  extraType?: ExtraType;
  /**
   * Extra runs for this delivery:
   * - NONE: must be 0
   * - WIDE: total wide runs (defaults to 1; e.g. 2 for wide + 1 run run)
   * - NO_BALL: penalty + any extra runs (defaults to 1; must be >= 1)
   * - BYE / LEG_BYE: runs scored (1-4 typically; must be >= 1)
   */
  extraRuns?: number;
  isWicket?: boolean;
  dismissalType?: DismissalType;
  dismissedPlayerId?: string;
  fielderId?: string;
  /** Optional explicit next bowler when an over completes. */
  nextBowlerId?: string;
}

export interface RecordedDelivery {
  matchId: string;
  edition: number;
  seq: number;
  inningsNumber: 1 | 2;
  overNumber: number;
  ballInOver: number;
  overDisplay: string;
  isLegal: boolean;
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  batterRuns: number;
  extraType: ExtraType;
  extraRuns: number;
  totalRuns: number;
  isWicket: boolean;
  dismissalType: DismissalType;
  dismissedPlayerId: string | null;
  fielderId: string | null;
  inningsRunsAfter: number;
  inningsWicketsAfter: number;
  inningsLegalBallsAfter: number;
  crrAfter: number;
  rrrAfter: number | null;
}

export type TransitionEvent =
  | { type: 'OVER_COMPLETED'; inningsNumber: 1 | 2; completedOver: number; isMaiden: boolean }
  | { type: 'INNINGS_COMPLETED'; inningsNumber: 1 | 2; runs: number; wickets: number; overs: string; targetRuns: number | null }
  | { type: 'MATCH_COMPLETED'; winnerTeamId: string | null; isTie: boolean; resultSummary: string };

export interface ApplyDeliveryResult {
  match: MatchState;
  delivery: RecordedDelivery;
  events: TransitionEvent[];
}

export interface MatchSetupInput {
  matchId: string;
  teamAId: string;
  teamBId: string;
  battingFirstTeamId: string;
  bowlingFirstTeamId: string;
  battingFirstLineup: string[];
  bowlingFirstLineup: string[];
  openingBowlerId?: string;
  edition?: number;
  initialNextSeq?: number;
}

export class ScoringRuleError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ScoringRuleError';
    this.code = code;
    Object.setPrototypeOf(this, ScoringRuleError.prototype);
  }
}
