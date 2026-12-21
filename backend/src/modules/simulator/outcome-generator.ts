import type { DeliveryInput, DismissalType } from '../cricket-engine/index.js';

export type OutcomeKey =
  | 'DOT'
  | 'SINGLE'
  | 'DOUBLE'
  | 'TRIPLE'
  | 'FOUR'
  | 'SIX'
  | 'WIDE'
  | 'NO_BALL'
  | 'BYE'
  | 'LEG_BYE'
  | 'WICKET';

export type OutcomeWeights = Record<OutcomeKey, number>;

/**
 * Default T20 probability distribution (weights sum to 100).
 * Tuned to produce realistic T20 scoring (~8.0–9.5 RPO, ~6–8 wickets per innings).
 */
export const DEFAULT_T20_OUTCOME_WEIGHTS: OutcomeWeights = {
  DOT: 30,
  SINGLE: 33,
  DOUBLE: 8,
  TRIPLE: 1,
  FOUR: 11,
  SIX: 6,
  WIDE: 3,
  NO_BALL: 1,
  BYE: 1,
  LEG_BYE: 1,
  WICKET: 5,
};

const WICKET_DISMISSAL_WEIGHTS: Array<{ type: DismissalType; weight: number }> = [
  { type: 'CAUGHT', weight: 52 },
  { type: 'BOWLED', weight: 22 },
  { type: 'LBW', weight: 14 },
  { type: 'RUN_OUT', weight: 7 },
  { type: 'STUMPED', weight: 3 },
  { type: 'HIT_WICKET', weight: 2 },
];

export interface OutcomeGeneratorOptions {
  weights?: Partial<OutcomeWeights>;
  rng?: () => number;
}

function validateWeights(weights: OutcomeWeights): number {
  let total = 0;
  for (const [key, weight] of Object.entries(weights)) {
    if (!Number.isFinite(weight) || weight < 0) {
      throw new Error(`Invalid outcome weight for ${key}: ${String(weight)}`);
    }
    total += weight;
  }
  if (total <= 0) {
    throw new Error('Outcome weights must sum to a positive number');
  }
  return total;
}

export class OutcomeGenerator {
  private readonly weights: OutcomeWeights;
  private readonly totalWeight: number;
  private readonly rng: () => number;
  private readonly orderedEntries: Array<[OutcomeKey, number]>;

  constructor(options: OutcomeGeneratorOptions = {}) {
    this.weights = {
      ...DEFAULT_T20_OUTCOME_WEIGHTS,
      ...options.weights,
    };
    this.totalWeight = validateWeights(this.weights);
    this.rng = options.rng ?? Math.random;
    this.orderedEntries = Object.entries(this.weights) as Array<[OutcomeKey, number]>;
  }

  public getWeights(): OutcomeWeights {
    return { ...this.weights };
  }

  public nextOutcomeKey(): OutcomeKey {
    const sample = Math.max(0, Math.min(0.999999999, this.rng())) * this.totalWeight;
    let cumulative = 0;

    for (const [key, weight] of this.orderedEntries) {
      cumulative += weight;
      if (sample < cumulative) {
        return key;
      }
    }

    return this.orderedEntries[this.orderedEntries.length - 1]?.[0] ?? 'DOT';
  }

  private pickDismissalType(): DismissalType {
    const total = WICKET_DISMISSAL_WEIGHTS.reduce((sum, item) => sum + item.weight, 0);
    const sample = Math.max(0, Math.min(0.999999999, this.rng())) * total;
    let cumulative = 0;

    for (const item of WICKET_DISMISSAL_WEIGHTS) {
      cumulative += item.weight;
      if (sample < cumulative) {
        return item.type;
      }
    }
    return 'CAUGHT';
  }

  private pickByeRuns(): number {
    const r = this.rng();
    if (r < 0.7) return 1;
    if (r < 0.92) return 2;
    return 4;
  }

  public nextDelivery(): DeliveryInput {
    const key = this.nextOutcomeKey();

    switch (key) {
      case 'DOT':
        return { batterRuns: 0, extraType: 'NONE', extraRuns: 0 };
      case 'SINGLE':
        return { batterRuns: 1, extraType: 'NONE', extraRuns: 0 };
      case 'DOUBLE':
        return { batterRuns: 2, extraType: 'NONE', extraRuns: 0 };
      case 'TRIPLE':
        return { batterRuns: 3, extraType: 'NONE', extraRuns: 0 };
      case 'FOUR':
        return { batterRuns: 4, extraType: 'NONE', extraRuns: 0 };
      case 'SIX':
        return { batterRuns: 6, extraType: 'NONE', extraRuns: 0 };
      case 'WIDE': {
        const extra = this.rng() < 0.15 ? 2 : 1;
        return { batterRuns: 0, extraType: 'WIDE', extraRuns: extra };
      }
      case 'NO_BALL': {
        const r = this.rng();
        const batterRuns = r < 0.45 ? 0 : r < 0.75 ? 1 : r < 0.9 ? 4 : 6;
        return { batterRuns, extraType: 'NO_BALL', extraRuns: 1 };
      }
      case 'BYE':
        return { batterRuns: 0, extraType: 'BYE', extraRuns: this.pickByeRuns() };
      case 'LEG_BYE':
        return { batterRuns: 0, extraType: 'LEG_BYE', extraRuns: this.pickByeRuns() };
      case 'WICKET': {
        const dismissalType = this.pickDismissalType();
        return {
          batterRuns: 0,
          extraType: 'NONE',
          extraRuns: 0,
          isWicket: true,
          dismissalType,
        };
      }
    }
  }
}
