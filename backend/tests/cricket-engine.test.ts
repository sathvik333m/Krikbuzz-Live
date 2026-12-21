import { describe, it, expect } from 'vitest';
import {
  applyDelivery,
  calculateEconomyRate,
  calculateRequiredRunRate,
  calculateRunRate,
  calculateStrikeRate,
  createMatchState,
  formatOvers,
  ScoringRuleError,
  startNextDemoEdition,
  startSecondInnings,
} from '../src/modules/cricket-engine/index.js';
import type { MatchState } from '../src/modules/cricket-engine/index.js';

const IND_LINEUP = Array.from({ length: 11 }, (_, i) => `IND_${i + 1}`);
const AUS_LINEUP = Array.from({ length: 11 }, (_, i) => `AUS_${i + 1}`);

function createDemoMatch(initialNextSeq = 0): MatchState {
  return createMatchState({
    matchId: 'demo',
    teamAId: 'IND',
    teamBId: 'AUS',
    battingFirstTeamId: 'IND',
    bowlingFirstTeamId: 'AUS',
    battingFirstLineup: IND_LINEUP,
    bowlingFirstLineup: AUS_LINEUP,
    openingBowlerId: 'AUS_11',
    initialNextSeq,
  });
}

describe('Cricket Scoring Engine — helpers', () => {
  it('formats overs accurately from legal ball counts', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(22)).toBe('3.4');
    expect(formatOvers(120)).toBe('20.0');
  });

  it('calculates CRR, RRR, strike rate, and economy rate', () => {
    expect(calculateRunRate(0, 0)).toBe(0);
    expect(calculateRunRate(36, 24)).toBe(9);
    expect(calculateRunRate(50, 31)).toBe(9.68);

    expect(calculateRequiredRunRate(null, 50, 30)).toBeNull();
    expect(calculateRequiredRunRate(150, 150, 100)).toBe(0);
    expect(calculateRequiredRunRate(150, 120, 102)).toBe(10); // 30 off 18 balls
    expect(calculateRequiredRunRate(150, 140, 120)).toBeNull();

    expect(calculateStrikeRate(0, 0)).toBe(0);
    expect(calculateStrikeRate(45, 30)).toBe(150);

    expect(calculateEconomyRate(0, 0)).toBe(0);
    expect(calculateEconomyRate(24, 18)).toBe(8);
  });
});

describe('Cricket Scoring Engine — deliveries, extras & strike rotation', () => {
  it('scores dots, singles, doubles, triples, fours, and sixes accurately without mutating input', () => {
    const initial = createDemoMatch();

    // Ball 1: Dot ball
    const r1 = applyDelivery(initial, { batterRuns: 0 });
    expect(initial.nextSeq).toBe(0); // immutability check
    expect(r1.delivery.seq).toBe(1);
    expect(r1.delivery.isLegal).toBe(true);
    expect(r1.delivery.overDisplay).toBe('0.1');
    expect(r1.match.innings[1].runs).toBe(0);
    expect(r1.match.innings[1].legalBalls).toBe(1);

    // Ball 2: Single (rotates strike IND_1 -> IND_2)
    const r2 = applyDelivery(r1.match, { batterRuns: 1 });
    expect(r2.match.innings[1].currentStrikerId).toBe('IND_2');
    expect(r2.match.innings[1].currentNonStrikerId).toBe('IND_1');

    // Ball 3: Double (keeps IND_2 on strike)
    const r3 = applyDelivery(r2.match, { batterRuns: 2 });
    expect(r3.match.innings[1].currentStrikerId).toBe('IND_2');

    // Ball 4: Triple (rotates IND_2 -> IND_1)
    const r4 = applyDelivery(r3.match, { batterRuns: 3 });
    expect(r4.match.innings[1].currentStrikerId).toBe('IND_1');

    // Ball 5: Four
    const r5 = applyDelivery(r4.match, { batterRuns: 4 });
    expect(r5.match.innings[1].batterStats.IND_1?.fours).toBe(1);

    // Ball 6: Six (completes over 0, swaps strike at end of over -> IND_2 on strike)
    const r6 = applyDelivery(r5.match, { batterRuns: 6 });
    expect(r6.delivery.overDisplay).toBe('1.0');
    expect(r6.events.some((e) => e.type === 'OVER_COMPLETED' && !e.isMaiden)).toBe(true);
    expect(r6.match.innings[1].runs).toBe(16);
    expect(r6.match.innings[1].legalBalls).toBe(6);
    expect(r6.match.innings[1].currentStrikerId).toBe('IND_2');
    expect(r6.match.innings[1].currentBowlerId).not.toBe('AUS_11'); // rotated bowler

    expect(r6.match.innings[1].batterStats.IND_1).toMatchObject({
      runs: 11, // 0 + 1 + 4 + 6
      ballsFaced: 4,
      fours: 1,
      sixes: 1,
    });
    expect(r6.match.innings[1].batterStats.IND_2).toMatchObject({
      runs: 5, // 2 + 3
      ballsFaced: 2,
    });
    expect(r6.match.innings[1].bowlerStats.AUS_11).toMatchObject({
      legalBalls: 6,
      runsConceded: 16,
      maidens: 0,
    });
  });

  it('cancels strike swap when odd run is scored on the final legal ball of an over', () => {
    let m = createDemoMatch();
    for (let i = 0; i < 5; i += 1) {
      m = applyDelivery(m, { batterRuns: 0 }).match;
    }
    expect(m.innings[1].currentStrikerId).toBe('IND_1');

    // Ball 6: 1 run -> odd run swaps IND_1->IND_2, over end swaps IND_2->IND_1
    const after = applyDelivery(m, { batterRuns: 1 });
    expect(after.match.innings[1].currentStrikerId).toBe('IND_1');
    expect(after.delivery.overDisplay).toBe('1.0');
  });

  it('handles multiple wides and no-balls inside one over without incrementing legalBalls', () => {
    let m = createDemoMatch();

    // Wide (1), Wide+1 (2), No-ball (1), No-ball + 4 off bat (5)
    m = applyDelivery(m, { extraType: 'WIDE', extraRuns: 1 }).match;
    m = applyDelivery(m, { extraType: 'WIDE', extraRuns: 2 }).match; // +1 run run swaps strike
    expect(m.innings[1].currentStrikerId).toBe('IND_2');
    m = applyDelivery(m, { extraType: 'NO_BALL', batterRuns: 0 }).match;
    const nbFour = applyDelivery(m, { extraType: 'NO_BALL', batterRuns: 4 });
    m = nbFour.match;

    expect(nbFour.delivery.seq).toBe(4);
    expect(nbFour.delivery.isLegal).toBe(false);
    expect(m.innings[1].legalBalls).toBe(0);
    expect(m.innings[1].wides).toBe(3);
    expect(m.innings[1].noBalls).toBe(2);
    expect(m.innings[1].runs).toBe(9); // 1 + 2 + 1 + (1 + 4)

    // IND_2 faced 2 no-balls (counts as ballsFaced) and scored 4 off the bat; wides did NOT count
    expect(m.innings[1].batterStats.IND_2).toMatchObject({
      runs: 4,
      ballsFaced: 2,
      fours: 1,
    });
    expect(m.innings[1].batterStats.IND_1?.ballsFaced).toBe(0);
    expect(m.innings[1].bowlerStats.AUS_11).toMatchObject({
      legalBalls: 0,
      wides: 2,
      noBalls: 2,
      runsConceded: 9,
    });

    // Now bowl 6 legal dots to finish over 0 (total 10 sequences in over 0)
    for (let i = 0; i < 6; i += 1) {
      m = applyDelivery(m, { batterRuns: 0 }).match;
    }
    expect(m.nextSeq).toBe(10);
    expect(m.innings[1].legalBalls).toBe(6);
    expect(m.innings[1].bowlerStats.AUS_11?.legalBalls).toBe(6);
  });

  it('credits byes and leg-byes to team extras only, never to batter or bowler runs', () => {
    let m = createDemoMatch();
    m = applyDelivery(m, { extraType: 'BYE', extraRuns: 2 }).match;
    m = applyDelivery(m, { extraType: 'LEG_BYE', extraRuns: 4 }).match;
    // Complete maiden over with 4 dots
    for (let i = 0; i < 4; i += 1) {
      m = applyDelivery(m, { batterRuns: 0 }).match;
    }

    expect(m.innings[1].runs).toBe(6);
    expect(m.innings[1].byes).toBe(2);
    expect(m.innings[1].legByes).toBe(4);
    expect(m.innings[1].batterStats.IND_1?.runs).toBe(0);
    expect(m.innings[1].batterStats.IND_1?.ballsFaced).toBe(6);
    // Byes & leg-byes are NOT charged to bowler, so this counts as a maiden over
    expect(m.innings[1].bowlerStats.AUS_11).toMatchObject({
      legalBalls: 6,
      runsConceded: 0,
      maidens: 1,
    });
  });

  it('rejects batterRuns on WIDE, BYE, and LEG_BYE deliveries', () => {
    const m = createDemoMatch();
    expect(() => applyDelivery(m, { extraType: 'WIDE', batterRuns: 1 })).toThrow(ScoringRuleError);
    expect(() => applyDelivery(m, { extraType: 'BYE', batterRuns: 2, extraRuns: 2 })).toThrow(ScoringRuleError);
    expect(() => applyDelivery(m, { extraType: 'LEG_BYE', batterRuns: 1, extraRuns: 1 })).toThrow(ScoringRuleError);
  });
});

describe('Cricket Scoring Engine — wickets and dismissal restrictions', () => {
  it('enforces dismissal restrictions on WIDE and NO_BALL deliveries', () => {
    const m = createDemoMatch();

    // Disallowed on WIDE
    expect(() =>
      applyDelivery(m, { extraType: 'WIDE', isWicket: true, dismissalType: 'BOWLED' }),
    ).toThrow(ScoringRuleError);
    expect(() =>
      applyDelivery(m, { extraType: 'WIDE', isWicket: true, dismissalType: 'CAUGHT' }),
    ).toThrow(ScoringRuleError);
    expect(() =>
      applyDelivery(m, { extraType: 'WIDE', isWicket: true, dismissalType: 'LBW' }),
    ).toThrow(ScoringRuleError);

    // Allowed on WIDE: STUMPED (credited to bowler)
    const stumped = applyDelivery(m, {
      extraType: 'WIDE',
      isWicket: true,
      dismissalType: 'STUMPED',
      fielderId: 'AUS_7',
    });
    expect(stumped.match.innings[1].wickets).toBe(1);
    expect(stumped.match.innings[1].bowlerStats.AUS_11?.wickets).toBe(1);
    expect(stumped.match.innings[1].currentStrikerId).toBe('IND_3');

    // Disallowed on NO_BALL
    expect(() =>
      applyDelivery(m, { extraType: 'NO_BALL', isWicket: true, dismissalType: 'BOWLED' }),
    ).toThrow(ScoringRuleError);
    expect(() =>
      applyDelivery(m, { extraType: 'NO_BALL', isWicket: true, dismissalType: 'STUMPED' }),
    ).toThrow(ScoringRuleError);

    // Allowed on NO_BALL: RUN_OUT (NOT credited to bowler, non-striker allowed)
    const runOut = applyDelivery(stumped.match, {
      extraType: 'NO_BALL',
      isWicket: true,
      dismissalType: 'RUN_OUT',
      dismissedPlayerId: 'IND_2',
      fielderId: 'AUS_4',
    });
    expect(runOut.match.innings[1].wickets).toBe(2);
    expect(runOut.match.innings[1].bowlerStats.AUS_11?.wickets).toBe(1); // unchanged
    expect(runOut.match.innings[1].batterStats.IND_2?.isOut).toBe(true);
    expect(runOut.match.innings[1].currentNonStrikerId).toBe('IND_4');
  });

  it('rejects non-RUN_OUT dismissal for non-striker', () => {
    const m = createDemoMatch();
    expect(() =>
      applyDelivery(m, {
        isWicket: true,
        dismissalType: 'BOWLED',
        dismissedPlayerId: 'IND_2',
      }),
    ).toThrow(ScoringRuleError);
  });
});

describe('Cricket Scoring Engine — innings lifecycle, target, win/tie & demo rollover', () => {
  it('completes 1st innings after 20 overs and sets targetRuns = runs + 1', () => {
    let m = createDemoMatch();
    // 120 legal deliveries of 1 run each = 120/0 in 20.0 overs
    for (let i = 0; i < 120; i += 1) {
      m = applyDelivery(m, { batterRuns: 1 }).match;
    }

    expect(m.status).toBe('INNINGS_BREAK');
    expect(m.innings[1].status).toBe('COMPLETED');
    expect(m.innings[1].legalBalls).toBe(120);
    expect(m.innings[1].runs).toBe(120);
    expect(m.targetRuns).toBe(121);
  });

  it('completes 1st innings early when all 10 wickets fall and chases to victory by wickets', () => {
    let m = createDemoMatch();
    // Score a quick 10 runs, then lose 10 wickets
    m = applyDelivery(m, { batterRuns: 6 }).match;
    m = applyDelivery(m, { batterRuns: 4 }).match;
    for (let w = 0; w < 10; w += 1) {
      m = applyDelivery(m, { isWicket: true, dismissalType: 'BOWLED' }).match;
    }

    expect(m.status).toBe('INNINGS_BREAK');
    expect(m.innings[1].wickets).toBe(10);
    expect(m.targetRuns).toBe(11);

    // Start 2nd innings (target 11)
    m = startSecondInnings(m, 'IND_10');
    expect(m.status).toBe('LIVE');
    expect(m.currentInningsNumber).toBe(2);

    // AUS chases with 6 + 6 = 12 (wins by 10 wickets)
    m = applyDelivery(m, { batterRuns: 6 }).match;
    const win = applyDelivery(m, { batterRuns: 6 });

    expect(win.match.status).toBe('COMPLETED');
    expect(win.match.winnerTeamId).toBe('AUS');
    expect(win.match.isTie).toBe(false);
    expect(win.match.resultSummary).toBe('AUS won by 10 wickets');

    // Continuous demo edition rollover preserves nextSeq monotonically
    const prevSeq = win.match.nextSeq;
    const nextEdition = startNextDemoEdition(win.match);
    expect(nextEdition.edition).toBe(2);
    expect(nextEdition.status).toBe('LIVE');
    expect(nextEdition.nextSeq).toBe(prevSeq);
    const firstBallEd2 = applyDelivery(nextEdition, { batterRuns: 4 });
    expect(firstBallEd2.delivery.seq).toBe(prevSeq + 1);
    expect(firstBallEd2.delivery.edition).toBe(2);
  });

  it('determines defending team win by runs and tie accurately', () => {
    // Win by runs
    let m1 = createDemoMatch();
    m1 = applyDelivery(m1, { batterRuns: 6 }).match;
    for (let w = 0; w < 10; w += 1) {
      m1 = applyDelivery(m1, { isWicket: true, dismissalType: 'CAUGHT' }).match;
    }
    m1 = startSecondInnings(m1);
    m1 = applyDelivery(m1, { batterRuns: 4 }).match;
    for (let w = 0; w < 10; w += 1) {
      m1 = applyDelivery(m1, { isWicket: true, dismissalType: 'LBW' }).match;
    }
    expect(m1.status).toBe('COMPLETED');
    expect(m1.winnerTeamId).toBe('IND');
    expect(m1.resultSummary).toBe('IND won by 2 runs');

    // Tie
    let m2 = createDemoMatch();
    m2 = applyDelivery(m2, { batterRuns: 6 }).match;
    for (let w = 0; w < 10; w += 1) {
      m2 = applyDelivery(m2, { isWicket: true, dismissalType: 'BOWLED' }).match;
    }
    m2 = startSecondInnings(m2);
    m2 = applyDelivery(m2, { batterRuns: 6 }).match;
    for (let w = 0; w < 10; w += 1) {
      m2 = applyDelivery(m2, { isWicket: true, dismissalType: 'BOWLED' }).match;
    }
    expect(m2.status).toBe('COMPLETED');
    expect(m2.winnerTeamId).toBeNull();
    expect(m2.isTie).toBe(true);
    expect(m2.resultSummary).toBe('Match tied');
  });
});
