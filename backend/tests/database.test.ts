import 'dotenv/config';
import { describe, it, expect, afterAll } from 'vitest';
import bcrypt from 'bcryptjs';
import type { Prisma } from '@prisma/client';
import {
  PrismaClient,
  PredictionBucket,
  AiCommentaryKind,
  AiJobStatus,
  ModerationStatus,
  MatchStatus,
  InningsStatus,
} from '@prisma/client';

const prisma = new PrismaClient();

const TEST_MATCH_ID = 'test-db-match-1';
const TEST_MATCH_ID_2 = 'test-db-match-2';
const TEST_USER_EMAIL = 'db-test-user@krikbuzz.live';

async function cleanupTestRecords(): Promise<void> {
  await prisma.match.deleteMany({
    where: { id: { in: [TEST_MATCH_ID, TEST_MATCH_ID_2] } },
  });
  await prisma.user.deleteMany({
    where: { email: TEST_USER_EMAIL },
  });
}

describe('Database schema, constraints, and seed', () => {
  afterAll(async () => {
    await cleanupTestRecords();
    await prisma.$disconnect();
  });

  it('has seeded admin, demo fan, teams, players, and literal "demo" match', async () => {
    const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase() ?? 'admin@krikbuzz.live';
    const fanEmail = process.env.SEED_FAN_EMAIL?.trim().toLowerCase() ?? 'fan@krikbuzz.live';

    const admin = await prisma.user.findUnique({ where: { email: adminEmail } });
    const fan = await prisma.user.findUnique({ where: { email: fanEmail } });

    expect(admin).not.toBeNull();
    expect(admin?.role).toBe('ADMIN');
    expect(fan).not.toBeNull();
    expect(fan?.role).toBe('USER');

    // Password hashes must never equal plain passwords
    const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? '';
    if (adminPassword && admin) {
      expect(admin.passwordHash).not.toBe(adminPassword);
      expect(await bcrypt.compare(adminPassword, admin.passwordHash)).toBe(true);
    }

    const teamsCount = await prisma.team.count();
    const playersCount = await prisma.player.count();
    expect(teamsCount).toBeGreaterThanOrEqual(4);
    expect(playersCount).toBeGreaterThanOrEqual(44);

    const demoMatch = await prisma.match.findUnique({
      where: { id: 'demo' },
      include: { teamA: true, teamB: true, innings: true },
    });
    expect(demoMatch).not.toBeNull();
    expect(demoMatch?.id).toBe('demo');
    expect(demoMatch?.isDemo).toBe(true);
    expect(demoMatch?.innings.length).toBeGreaterThanOrEqual(1);
    expect(demoMatch?.teamA.code).toBe('IND');
    expect(demoMatch?.teamB.code).toBe('AUS');
  });

  it('enforces unique user email and unique team code constraints', async () => {
    const hash = await bcrypt.hash('TestPassword123!', 10);
    await prisma.user.create({
      data: { email: TEST_USER_EMAIL, passwordHash: hash, name: 'DB Test User' },
    });

    await expect(
      prisma.user.create({
        data: { email: TEST_USER_EMAIL, passwordHash: hash, name: 'Duplicate Email' },
      }),
    ).rejects.toMatchObject({
      code: 'P2002',
    } satisfies Partial<Prisma.PrismaClientKnownRequestError>);

    await expect(
      prisma.team.create({
        data: { code: 'IND', name: 'Duplicate India', shortName: 'IND', primaryColor: '#000000' },
      }),
    ).rejects.toMatchObject({
      code: 'P2002',
    } satisfies Partial<Prisma.PrismaClientKnownRequestError>);
  });

  it('rejects invalid foreign key references', async () => {
    await expect(
      prisma.player.create({
        data: {
          teamId: 'non-existent-team-id',
          name: 'Ghost Player',
          role: 'BATTER',
        },
      }),
    ).rejects.toMatchObject({
      code: 'P2003',
    } satisfies Partial<Prisma.PrismaClientKnownRequestError>);
  });

  it('enforces per-match ball sequence uniqueness and supports ordered since queries', async () => {
    const ind = await prisma.team.findUniqueOrThrow({ where: { code: 'IND' }, include: { players: true } });
    const aus = await prisma.team.findUniqueOrThrow({ where: { code: 'AUS' }, include: { players: true } });

    const match1 = await prisma.match.create({
      data: {
        id: TEST_MATCH_ID,
        title: 'Test Match 1',
        venue: 'Test Ground',
        teamAId: ind.id,
        teamBId: aus.id,
        status: MatchStatus.LIVE,
      },
    });
    const match2 = await prisma.match.create({
      data: {
        id: TEST_MATCH_ID_2,
        title: 'Test Match 2',
        venue: 'Test Ground',
        teamAId: ind.id,
        teamBId: aus.id,
        status: MatchStatus.LIVE,
      },
    });

    const inn1 = await prisma.innings.create({
      data: {
        matchId: match1.id,
        edition: 1,
        inningsNumber: 1,
        battingTeamId: ind.id,
        bowlingTeamId: aus.id,
        status: InningsStatus.ACTIVE,
      },
    });
    const inn2 = await prisma.innings.create({
      data: {
        matchId: match2.id,
        edition: 1,
        inningsNumber: 1,
        battingTeamId: ind.id,
        bowlingTeamId: aus.id,
        status: InningsStatus.ACTIVE,
      },
    });

    const batterId = ind.players[0]!.id;
    const nonStrikerId = ind.players[1]!.id;
    const bowlerId = aus.players[0]!.id;

    const d1 = await prisma.delivery.create({
      data: {
        matchId: match1.id,
        inningsId: inn1.id,
        seq: 1,
        inningsNumber: 1,
        overNumber: 0,
        ballInOver: 1,
        isLegal: true,
        batterId,
        nonStrikerId,
        bowlerId,
        batterRuns: 4,
        totalRuns: 4,
        inningsRunsAfter: 4,
        inningsWicketsAfter: 0,
        inningsLegalBallsAfter: 1,
        overDisplay: '0.1',
      },
    });

    await prisma.delivery.create({
      data: {
        matchId: match1.id,
        inningsId: inn1.id,
        seq: 2,
        inningsNumber: 1,
        overNumber: 0,
        ballInOver: 2,
        isLegal: true,
        batterId,
        nonStrikerId,
        bowlerId,
        batterRuns: 1,
        totalRuns: 1,
        inningsRunsAfter: 5,
        inningsWicketsAfter: 0,
        inningsLegalBallsAfter: 2,
        overDisplay: '0.2',
      },
    });

    // Duplicate seq within the same match must fail
    await expect(
      prisma.delivery.create({
        data: {
          matchId: match1.id,
          inningsId: inn1.id,
          seq: 1,
          inningsNumber: 1,
          overNumber: 0,
          ballInOver: 3,
          isLegal: true,
          batterId,
          nonStrikerId,
          bowlerId,
          totalRuns: 0,
          inningsRunsAfter: 5,
          inningsWicketsAfter: 0,
          inningsLegalBallsAfter: 3,
          overDisplay: '0.3',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    // Same seq=1 in a DIFFERENT match must succeed
    const otherMatchBall = await prisma.delivery.create({
      data: {
        matchId: match2.id,
        inningsId: inn2.id,
        seq: 1,
        inningsNumber: 1,
        overNumber: 0,
        ballInOver: 1,
        isLegal: true,
        batterId,
        nonStrikerId,
        bowlerId,
        totalRuns: 0,
        inningsRunsAfter: 0,
        inningsWicketsAfter: 0,
        inningsLegalBallsAfter: 1,
        overDisplay: '0.1',
      },
    });
    expect(otherMatchBall.seq).toBe(1);

    // Efficient ordered replay query: GET /api/matches/:id/balls?since=1
    const replayed = await prisma.delivery.findMany({
      where: { matchId: match1.id, seq: { gt: 1 } },
      orderBy: { seq: 'asc' },
    });
    expect(replayed.map((b) => b.seq)).toEqual([2]);

    // Verify AICommentary relation to Delivery
    const commentary = await prisma.aICommentary.create({
      data: {
        matchId: match1.id,
        deliveryId: d1.id,
        seq: d1.seq,
        kind: AiCommentaryKind.BALL,
        content: 'Cracking cover drive for four.',
        model: 'gemini-3.5-flash-lite',
        status: AiJobStatus.COMPLETED,
      },
    });
    expect(commentary.deliveryId).toBe(d1.id);
  });

  it('enforces one prediction per user per match/edition/innings/over and links chat/scores', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: TEST_USER_EMAIL } });

    const pred = await prisma.prediction.create({
      data: {
        matchId: TEST_MATCH_ID,
        edition: 1,
        inningsNumber: 1,
        overNumber: 2,
        userId: user.id,
        bucket: PredictionBucket.B6_10,
      },
    });
    expect(pred.bucket).toBe(PredictionBucket.B6_10);

    // Duplicate prediction for same user/match/edition/innings/over must fail
    await expect(
      prisma.prediction.create({
        data: {
          matchId: TEST_MATCH_ID,
          edition: 1,
          inningsNumber: 1,
          overNumber: 2,
          userId: user.id,
          bucket: PredictionBucket.B11_PLUS,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    const score = await prisma.predictionScore.create({
      data: {
        matchId: TEST_MATCH_ID,
        edition: 1,
        userId: user.id,
        totalPoints: 10,
        correctCount: 1,
        totalPredictions: 1,
        currentStreak: 1,
      },
    });
    expect(score.totalPoints).toBe(10);

    const chat = await prisma.chatMessage.create({
      data: {
        matchId: TEST_MATCH_ID,
        userId: user.id,
        content: 'Great start to the innings!',
        moderationStatus: ModerationStatus.APPROVED,
      },
    });
    expect(chat.userId).toBe(user.id);
  });
});
