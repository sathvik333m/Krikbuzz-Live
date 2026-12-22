import 'dotenv/config';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { InningsStatus, MatchStatus, UserRole } from '@prisma/client';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import { matchEventBus } from '../src/modules/realtime/event-bus.js';
import type { BallEventPayload } from '../src/modules/realtime/event-bus.js';
import { OutcomeGenerator } from '../src/modules/simulator/outcome-generator.js';
import { DemoSimulator } from '../src/modules/simulator/simulator.service.js';
import {
  advanceMatchLifecycle,
  recordDelivery,
} from '../src/modules/matches/matches.service.js';

const TEST_MATCH_ID = 'test-sim-match-phase5';
const ADMIN_EMAIL = 'phase5-admin@krikbuzz.live';
const FAN_EMAIL = 'phase5-fan@krikbuzz.live';

async function cleanup(): Promise<void> {
  await prisma.match.deleteMany({ where: { id: TEST_MATCH_ID } });
  await prisma.user.deleteMany({ where: { email: { in: [ADMIN_EMAIL, FAN_EMAIL] } } });
}

describe('OutcomeGenerator (configurable probability distributions)', () => {
  it('produces deterministic outcomes with an injectable RNG and respects custom weights', () => {
    const fourOnly = new OutcomeGenerator({
      weights: {
        DOT: 0,
        SINGLE: 0,
        DOUBLE: 0,
        TRIPLE: 0,
        FOUR: 100,
        SIX: 0,
        WIDE: 0,
        NO_BALL: 0,
        BYE: 0,
        LEG_BYE: 0,
        WICKET: 0,
      },
      rng: () => 0.5,
    });

    const d = fourOnly.nextDelivery();
    expect(d).toEqual({ batterRuns: 4, extraType: 'NONE', extraRuns: 0 });
  });

  it('generates both legal and illegal deliveries under default T20 weights', () => {
    let seed = 42;
    const seededRng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const gen = new OutcomeGenerator({ rng: seededRng });

    const seen = new Set<string>();
    for (let i = 0; i < 400; i += 1) {
      const d = gen.nextDelivery();
      if (d.isWicket) {
        seen.add('WICKET');
      } else if (d.extraType && d.extraType !== 'NONE') {
        seen.add(d.extraType);
      } else {
        seen.add(`RUN_${d.batterRuns ?? 0}`);
      }
    }

    expect(seen.has('RUN_0')).toBe(true);
    expect(seen.has('RUN_1')).toBe(true);
    expect(seen.has('RUN_4')).toBe(true);
    expect(seen.has('RUN_6')).toBe(true);
    expect(seen.has('WIDE')).toBe(true);
    expect(seen.has('WICKET')).toBe(true);
  });

  it('rejects invalid outcome weights', () => {
    expect(
      () =>
        new OutcomeGenerator({
          weights: {
            DOT: 0,
            SINGLE: 0,
            DOUBLE: 0,
            TRIPLE: 0,
            FOUR: 0,
            SIX: 0,
            WIDE: 0,
            NO_BALL: 0,
            BYE: 0,
            LEG_BYE: 0,
            WICKET: 0,
          },
        }),
    ).toThrow();
  });
});

describe('Match API, Demo Simulator & Admin Simulation', () => {
  const app = createApp();
  let adminToken = '';
  let fanToken = '';

  beforeAll(async () => {
    await cleanup();

    const ind = await prisma.team.findUniqueOrThrow({
      where: { code: 'IND' },
      include: { players: { orderBy: { battingOrder: 'asc' } } },
    });
    const aus = await prisma.team.findUniqueOrThrow({
      where: { code: 'AUS' },
      include: { players: { orderBy: { bowlingOrder: 'asc' } } },
    });

    const passwordHash = await bcrypt.hash('Phase5Pass123!', 10);
    const admin = await prisma.user.create({
      data: { email: ADMIN_EMAIL, passwordHash, name: 'P5 Admin', role: UserRole.ADMIN },
    });
    const fan = await prisma.user.create({
      data: { email: FAN_EMAIL, passwordHash, name: 'P5 Fan', role: UserRole.USER },
    });

    adminToken = jwt.sign(
      { sub: admin.id, email: admin.email, role: admin.role, name: admin.name },
      env.JWT_SECRET,
      { expiresIn: '1h' },
    );
    fanToken = jwt.sign(
      { sub: fan.id, email: fan.email, role: fan.role, name: fan.name },
      env.JWT_SECRET,
      { expiresIn: '1h' },
    );

    const match = await prisma.match.create({
      data: {
        id: TEST_MATCH_ID,
        title: 'Phase 5 Test Match',
        venue: 'Test Oval',
        teamAId: ind.id,
        teamBId: aus.id,
        status: MatchStatus.LIVE,
        edition: 1,
        currentInningsNumber: 1,
        nextSeq: 0,
        isDemo: true,
        simEnabled: true,
        simIntervalMs: 100,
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
        currentBowlerId: aus.players.find((player) => player.bowlingOrder === 1)!.id,
      },
    });

    await prisma.battingStats.createMany({
      data: ind.players.filter((player) => player.battingOrder < 99).map((p, idx) => ({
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
        playerId: aus.players.find((player) => player.bowlingOrder === 1)!.id,
      },
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('lists matches including seeded "demo" with scorecard summary', async () => {
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);

    const demo = (res.body.matches as Array<{ id: string; status: string }>).find(
      (m) => m.id === 'demo',
    );
    expect(demo).toBeDefined();
    expect(demo?.status).toBeDefined();
  });

  it('rejects unauthorized and non-admin simulation requests', async () => {
    const unauth = await request(app).post(`/api/matches/${TEST_MATCH_ID}/simulate`).send({});
    expect(unauth.status).toBe(401);

    const forbidden = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({});
    expect(forbidden.status).toBe(403);
  });

  it('persists deliveries before publishing, maintains monotonic seq, and returns ordered balls?since=<seq>', async () => {
    const published: BallEventPayload[] = [];
    const unsubscribe = matchEventBus.subscribeMatch(TEST_MATCH_ID, (event) => {
      if (event.type === 'ball') {
        published.push(event);
      }
    });

    try {
      // Ball 1: FOUR
      const b1 = await request(app)
        .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ batterRuns: 4, extraType: 'NONE', extraRuns: 0 });
      expect(b1.status).toBe(201);
      expect(b1.body.type).toBe('ball');
      expect(b1.body.seq).toBe(1);
      expect(b1.body.score.runs).toBe(4);
      expect(b1.body.score.overs).toBe('0.1');

      // Ball 2: WIDE (must NOT advance legalBalls / overs)
      const b2 = await request(app)
        .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ extraType: 'WIDE', extraRuns: 1 });
      expect(b2.status).toBe(201);
      expect(b2.body.seq).toBe(2);
      expect(b2.body.isLegal).toBe(false);
      expect(b2.body.score.runs).toBe(5);
      expect(b2.body.score.overs).toBe('0.1');

      // Ball 3: SIX
      const b3 = await request(app)
        .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ batterRuns: 6 });
      expect(b3.status).toBe(201);
      expect(b3.body.seq).toBe(3);
      expect(b3.body.score.runs).toBe(11);
      expect(b3.body.score.overs).toBe('0.2');

      // Verify post-commit event emission order
      expect(published.map((e) => e.seq)).toEqual([1, 2, 3]);

      // Verify balls?since=1 returns strictly ordered [2, 3]
      const replay = await request(app).get(`/api/matches/${TEST_MATCH_ID}/balls?since=1`);
      expect(replay.status).toBe(200);
      expect(Array.isArray(replay.body.balls)).toBe(true);
      expect((replay.body.balls as BallEventPayload[]).map((b) => b.seq)).toEqual([2, 3]);
      expect(replay.body.lastSeq).toBe(3);

      // Verify invalid since -> 400 and unknown match -> 404
      const badSince = await request(app).get(`/api/matches/${TEST_MATCH_ID}/balls?since=-5`);
      expect(badSince.status).toBe(400);

      const missing = await request(app).get('/api/matches/non-existent-id/balls?since=0');
      expect(missing.status).toBe(404);

      // Verify scorecard detail endpoint
      const detail = await request(app).get(`/api/matches/${TEST_MATCH_ID}`);
      expect(detail.status).toBe(200);
      expect(detail.body.innings[0].runs).toBe(11);
      expect(detail.body.innings[0].extras.wides).toBe(1);
    } finally {
      unsubscribe();
    }
  });

  it('rejects illegal cricket rule input via admin simulate endpoint with 400', async () => {
    const res = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ extraType: 'NO_BALL', isWicket: true, dismissalType: 'BOWLED' });

    expect(res.status).toBe(400);
  });

  it('prevents duplicate simulator startup and supports safe stop/restart without resetting seq', async () => {
    const sim = new DemoSimulator({
      matchId: TEST_MATCH_ID,
      intervalMs: 80,
      outcomeGenerator: new OutcomeGenerator({
        weights: {
          DOT: 0,
          SINGLE: 100,
          DOUBLE: 0,
          TRIPLE: 0,
          FOUR: 0,
          SIX: 0,
          WIDE: 0,
          NO_BALL: 0,
          BYE: 0,
          LEG_BYE: 0,
          WICKET: 0,
        },
        rng: () => 0.5,
      }),
    });

    expect(sim.start()).toBe(true);
    // Second start() must be a safe no-op
    expect(sim.start()).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(sim.stop()).toBe(true);
    expect(sim.stop()).toBe(false);

    const midMatch = await prisma.match.findUniqueOrThrow({ where: { id: TEST_MATCH_ID } });
    expect(midMatch.nextSeq).toBeGreaterThan(3);
    const seqBeforeRestart = midMatch.nextSeq;

    // Restart and tick once — seq must strictly increase
    expect(sim.start()).toBe(true);
    await sim.tick();
    const restartDeadline = Date.now() + 1_000;
    let afterRestart = await prisma.match.findUniqueOrThrow({ where: { id: TEST_MATCH_ID } });
    while (afterRestart.nextSeq <= seqBeforeRestart && Date.now() < restartDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      afterRestart = await prisma.match.findUniqueOrThrow({ where: { id: TEST_MATCH_ID } });
    }
    sim.stop();

    expect(afterRestart.nextSeq).toBeGreaterThan(seqBeforeRestart);
  });

  it('completes innings, transitions to 2nd innings, completes match, and rolls over demo edition keeping nextSeq', async () => {
    // Take 10 wickets to end innings 1
    for (let i = 0; i < 10; i += 1) {
      await recordDelivery(TEST_MATCH_ID, { isWicket: true, dismissalType: 'BOWLED' });
    }

    const afterInn1 = await prisma.match.findUniqueOrThrow({ where: { id: TEST_MATCH_ID } });
    expect(afterInn1.status).toBe(MatchStatus.INNINGS_BREAK);
    expect(afterInn1.targetRuns).not.toBeNull();
    const target = afterInn1.targetRuns!;

    // Start 2nd innings
    const inn2Event = await advanceMatchLifecycle(TEST_MATCH_ID);
    expect(inn2Event?.status).toBe('LIVE');
    expect(inn2Event?.currentInningsNumber).toBe(2);
    const secondInnings = await prisma.innings.findUniqueOrThrow({
      where: { matchId_edition_inningsNumber: { matchId: TEST_MATCH_ID, edition: 1, inningsNumber: 2 } },
      include: { currentStriker: true, currentNonStriker: true, currentBowler: true },
    });
    expect(secondInnings.currentStriker?.name).toBe('Jake Fraser-McGurk');
    expect(secondInnings.currentNonStriker?.name).toBe('Sam Harper');
    expect(secondInnings.currentBowler?.name).toBe('Bhuvneshwar Kumar');

    // Chase target quickly with sixes
    const sixesNeeded = Math.ceil(target / 6);
    for (let i = 0; i < sixesNeeded; i += 1) {
      await recordDelivery(TEST_MATCH_ID, { batterRuns: 6 });
    }

    const completed = await prisma.match.findUniqueOrThrow({ where: { id: TEST_MATCH_ID } });
    expect(completed.status).toBe(MatchStatus.COMPLETED);
    expect(completed.resultSummary).toContain('won by');
    const seqAtCompletion = completed.nextSeq;

    // Demo rollover creates edition 2 WITHOUT resetting nextSeq
    const rollover = await advanceMatchLifecycle(TEST_MATCH_ID);
    expect(rollover?.edition).toBe(2);
    expect(rollover?.status).toBe('LIVE');
    expect(rollover?.currentInningsNumber).toBe(1);

    const ed2Match = await prisma.match.findUniqueOrThrow({ where: { id: TEST_MATCH_ID } });
    expect(ed2Match.edition).toBe(2);
    expect(ed2Match.nextSeq).toBe(seqAtCompletion);
    const nextFirstInnings = await prisma.innings.findUniqueOrThrow({
      where: { matchId_edition_inningsNumber: { matchId: TEST_MATCH_ID, edition: 2, inningsNumber: 1 } },
      include: { currentStriker: true, currentNonStriker: true, currentBowler: true },
    });
    expect(nextFirstInnings.currentStriker?.name).toBe('Jake Fraser-McGurk');
    expect(nextFirstInnings.currentNonStriker?.name).toBe('Sam Harper');
    expect(nextFirstInnings.currentBowler?.name).toBe('Bhuvneshwar Kumar');

    const firstEd2Ball = await recordDelivery(TEST_MATCH_ID, { batterRuns: 1 });
    expect(firstEd2Ball.ball.seq).toBe(seqAtCompletion + 1);
    expect(firstEd2Ball.ball.edition).toBe(2);
  });

  it('supports admin simulator status/start/stop idempotently via POST /api/matches/:id/simulate', async () => {
    const start1 = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start_simulator' });
    expect(start1.status).toBe(200);
    expect(start1.body.started).toBe(true);

    const start2 = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start_simulator' });
    expect(start2.status).toBe(200);
    expect(start2.body.started).toBe(false);
    expect(start2.body.alreadyRunning).toBe(true);

    const statusRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'status' });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.simulator.running).toBe(true);

    const stopRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'stop_simulator' });
    expect(stopRes.status).toBe(200);
    expect(stopRes.body.stopped).toBe(true);
  });
});
