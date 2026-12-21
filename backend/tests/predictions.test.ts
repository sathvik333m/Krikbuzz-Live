import 'dotenv/config';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { InningsStatus, MatchStatus, PredictionBucket, UserRole } from '@prisma/client';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import { recordDelivery } from '../src/modules/matches/matches.service.js';
import { matchEventBus } from '../src/modules/realtime/event-bus.js';
import type { LeaderboardUpdateEventPayload } from '../src/modules/realtime/event-bus.js';
import {
  POINTS_ADJACENT,
  POINTS_EXACT,
  POINTS_MISS,
  runsToBucket,
  scorePredictionBucket,
} from '../src/modules/predictions/predictions.service.js';

const TEST_MATCH_ID = 'test-predictions-phase7';
const FAN_A_EMAIL = 'p7-fana@krikbuzz.live';
const FAN_B_EMAIL = 'p7-fanb@krikbuzz.live';
const FAN_C_EMAIL = 'p7-fanc@krikbuzz.live';

async function cleanup(): Promise<void> {
  await prisma.match.deleteMany({ where: { id: TEST_MATCH_ID } });
  await prisma.user.deleteMany({
    where: { email: { in: [FAN_A_EMAIL, FAN_B_EMAIL, FAN_C_EMAIL] } },
  });
}

describe('Prediction scoring rules (unit)', () => {
  it('maps over run totals to exact buckets', () => {
    expect(runsToBucket(0)).toBe(PredictionBucket.B0_5);
    expect(runsToBucket(5)).toBe(PredictionBucket.B0_5);
    expect(runsToBucket(6)).toBe(PredictionBucket.B6_10);
    expect(runsToBucket(10)).toBe(PredictionBucket.B6_10);
    expect(runsToBucket(11)).toBe(PredictionBucket.B11_PLUS);
    expect(runsToBucket(24)).toBe(PredictionBucket.B11_PLUS);
  });

  it('awards 10 for exact, 3 for adjacent, and 0 for miss', () => {
    expect(scorePredictionBucket(PredictionBucket.B0_5, PredictionBucket.B0_5)).toEqual({
      points: POINTS_EXACT,
      isExact: true,
      isAdjacent: false,
    });
    expect(scorePredictionBucket(PredictionBucket.B0_5, PredictionBucket.B6_10)).toEqual({
      points: POINTS_ADJACENT,
      isExact: false,
      isAdjacent: true,
    });
    expect(scorePredictionBucket(PredictionBucket.B11_PLUS, PredictionBucket.B6_10)).toEqual({
      points: POINTS_ADJACENT,
      isExact: false,
      isAdjacent: true,
    });
    expect(scorePredictionBucket(PredictionBucket.B0_5, PredictionBucket.B11_PLUS)).toEqual({
      points: POINTS_MISS,
      isExact: false,
      isAdjacent: false,
    });
  });
});

describe('Prediction API, locking, concurrency, settlement & leaderboard', () => {
  const app = createApp();
  let tokenA = '';
  let tokenB = '';
  let tokenC = '';

  function signUser(user: { id: string; email: string; role: UserRole; name: string }): string {
    return jwt.sign(
      { sub: user.id, email: user.email, role: user.role, name: user.name },
      env.JWT_SECRET,
      { expiresIn: '1h' },
    );
  }

  beforeAll(async () => {
    await cleanup();

    const ind = await prisma.team.findUniqueOrThrow({
      where: { code: 'IND' },
      include: { players: { orderBy: { id: 'asc' } } },
    });
    const aus = await prisma.team.findUniqueOrThrow({
      where: { code: 'AUS' },
      include: { players: { orderBy: { id: 'asc' } } },
    });

    const passwordHash = await bcrypt.hash('Phase7Pass123!', 10);
    const fanA = await prisma.user.create({
      data: { email: FAN_A_EMAIL, passwordHash, name: 'Alice Fan', role: UserRole.USER },
    });
    const fanB = await prisma.user.create({
      data: { email: FAN_B_EMAIL, passwordHash, name: 'Bob Fan', role: UserRole.USER },
    });
    const fanC = await prisma.user.create({
      data: { email: FAN_C_EMAIL, passwordHash, name: 'Charlie Fan', role: UserRole.USER },
    });

    tokenA = signUser(fanA);
    tokenB = signUser(fanB);
    tokenC = signUser(fanC);

    const match = await prisma.match.create({
      data: {
        id: TEST_MATCH_ID,
        title: 'Phase 7 Predictions Test Match',
        venue: 'Test Stadium',
        teamAId: ind.id,
        teamBId: aus.id,
        status: MatchStatus.LIVE,
        edition: 1,
        currentInningsNumber: 1,
        nextSeq: 0,
        startedAt: new Date(),
      },
    });

    const inn1 = await prisma.innings.create({
      data: {
        matchId: match.id,
        edition: 1,
        inningsNumber: 1,
        battingTeamId: ind.id,
        bowlingTeamId: aus.id,
        status: InningsStatus.ACTIVE,
        currentStrikerId: ind.players[0]!.id,
        currentNonStrikerId: ind.players[1]!.id,
        currentBowlerId: aus.players[8]!.id,
      },
    });

    await prisma.battingStats.createMany({
      data: ind.players.map((p, idx) => ({
        matchId: match.id,
        inningsId: inn1.id,
        playerId: p.id,
        battingOrder: idx + 1,
      })),
    });

    await prisma.bowlingStats.create({
      data: {
        matchId: match.id,
        inningsId: inn1.id,
        playerId: aus.players[8]!.id,
      },
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('requires authentication and validates prediction payloads', async () => {
    const unauth = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(unauth.status).toBe(401);

    const badBucket = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 0, bucket: '100+' });
    expect(badBucket.status).toBe(400);

    const badOver = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 20, bucket: '0-5' });
    expect(badOver.status).toBe(400);
  });

  it('handles simultaneous duplicate submissions atomically (exactly 1 succeeds, others return 409)', async () => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
          .set('Authorization', `Bearer ${tokenA}`)
          .send({ innings: 1, over: 0, bucket: '0-5' }),
      ),
    );

    const created = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status === 409);

    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(4);
    expect(created[0]?.body.prediction.bucket).toBe('0-5');
  });

  it('locks an over immediately once ANY delivery (even a wide) is bowled', async () => {
    // Bowl an illegal WIDE as the very first delivery of over 0
    await recordDelivery(TEST_MATCH_ID, { extraType: 'WIDE', extraRuns: 1 });

    // Fan B attempts to predict over 0 AFTER it has started -> must be 409 PREDICTION_LOCKED
    const lockedRes = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });

    expect(lockedRes.status).toBe(409);
    expect(lockedRes.body.error.code).toBe('PREDICTION_LOCKED');

    // Predicting upcoming over 1 while over 0 is in progress succeeds
    const rA = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    const rB = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    const rC = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${tokenC}`)
      .send({ innings: 1, over: 1, bucket: '11+' });

    expect(rA.status).toBe(201);
    expect(rB.status).toBe(201);
    expect(rC.status).toBe(201);
  });

  it('scores exact (10), adjacent (3), and miss (0) on over completion and ranks leaderboard deterministically', async () => {
    const lbEvents: LeaderboardUpdateEventPayload[] = [];
    const unsubscribe = matchEventBus.subscribeMatch(TEST_MATCH_ID, (evt) => {
      if (evt.type === 'leaderboard_update') {
        lbEvents.push(evt);
      }
    });

    try {
      // Complete over 0 with 6 legal dots (total runs in over 0 = 1 from earlier wide -> "0-5")
      for (let i = 0; i < 6; i += 1) {
        await recordDelivery(TEST_MATCH_ID, { batterRuns: 0 });
      }
      // Alice got over 0 exact ("0-5") -> 10 pts

      // Now bowl over 1 totaling exactly 8 runs (4 + 2 + 1 + 1 + 0 + 0 = 8 -> "6-10")
      await recordDelivery(TEST_MATCH_ID, { batterRuns: 4 });
      await recordDelivery(TEST_MATCH_ID, { batterRuns: 2 });
      await recordDelivery(TEST_MATCH_ID, { batterRuns: 1 });
      await recordDelivery(TEST_MATCH_ID, { batterRuns: 1 });
      await recordDelivery(TEST_MATCH_ID, { batterRuns: 0 });
      await recordDelivery(TEST_MATCH_ID, { batterRuns: 0 });

      expect(lbEvents.map((e) => e.settledOver)).toEqual([0, 1]);

      const lbRes = await request(app).get(`/api/matches/${TEST_MATCH_ID}/leaderboard`);
      expect(lbRes.status).toBe(200);

      // Expected totals:
      // Alice: 10 (over 0 exact) + 3 (over 1 adjacent "0-5" vs 8) = 13 pts, 1 correct, 2 picks
      // Bob:   10 (over 1 exact "6-10" vs 8) = 10 pts, 1 correct, 1 pick
      // Charlie: 0 (over 1 miss "11+"? Wait: 11+ IS adjacent to 6-10!) = 3 pts, 0 correct, 1 pick
      expect(lbRes.body.leaderboard).toHaveLength(3);
      expect(lbRes.body.leaderboard[0]).toMatchObject({
        rank: 1,
        name: 'Alice Fan',
        totalPoints: 13,
        correctCount: 1,
        totalPredictions: 2,
      });
      expect(lbRes.body.leaderboard[1]).toMatchObject({
        rank: 2,
        name: 'Bob Fan',
        totalPoints: 10,
        correctCount: 1,
        totalPredictions: 1,
      });
      expect(lbRes.body.leaderboard[2]).toMatchObject({
        rank: 3,
        name: 'Charlie Fan',
        totalPoints: 3,
        correctCount: 0,
        totalPredictions: 1,
      });
    } finally {
      unsubscribe();
    }
  });

  it('awards 0 points for non-adjacent bucket miss ("0-5" vs "11+")', async () => {
    // Predict over 2 as "0-5" for Charlie, then score 12 runs in over 2
    const pred = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/predictions`)
      .set('Authorization', `Bearer ${tokenC}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(pred.status).toBe(201);

    // 2 sixes + 4 dots = 12 runs ("11+")
    await recordDelivery(TEST_MATCH_ID, { batterRuns: 6 });
    await recordDelivery(TEST_MATCH_ID, { batterRuns: 6 });
    for (let i = 0; i < 4; i += 1) {
      await recordDelivery(TEST_MATCH_ID, { batterRuns: 0 });
    }

    const mine = await request(app)
      .get(`/api/matches/${TEST_MATCH_ID}/predictions/me`)
      .set('Authorization', `Bearer ${tokenC}`);
    expect(mine.status).toBe(200);

    const over2Pred = (
      mine.body.predictions as Array<{ over: number; actualRuns: number; pointsAwarded: number }>
    ).find((p) => p.over === 2);
    expect(over2Pred).toMatchObject({
      over: 2,
      actualRuns: 12,
      pointsAwarded: 0,
    });
  });
});
