import 'dotenv/config';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { MatchStatus, UserRole } from '@prisma/client';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import { matchEventBus } from '../src/modules/realtime/event-bus.js';
import type { ChatMessageEventPayload } from '../src/modules/realtime/event-bus.js';
import {
  resetModerationChecker,
  setModerationChecker,
} from '../src/modules/ai/moderation.service.js';

const TEST_MATCH_ID = 'test-chat-phase8';
const OTHER_MATCH_ID = 'test-chat-rate-other';
const USER_1_EMAIL = 'p8-fan1@krikbuzz.live';
const USER_2_EMAIL = 'p8-fan2@krikbuzz.live';
const RATE_USER_EMAIL = 'p8-rate@krikbuzz.live';
const CONC_1_EMAIL = 'p8-conc1@krikbuzz.live';
const CONC_2_EMAIL = 'p8-conc2@krikbuzz.live';

async function cleanup(): Promise<void> {
  await prisma.match.deleteMany({ where: { id: { in: [TEST_MATCH_ID, OTHER_MATCH_ID] } } });
  await prisma.user.deleteMany({
    where: {
      email: { in: [USER_1_EMAIL, USER_2_EMAIL, RATE_USER_EMAIL, CONC_1_EMAIL, CONC_2_EMAIL] },
    },
  });
}

describe('Real-time fan chat, moderation & rate limiting', () => {
  const app = createApp();
  let token1 = '';
  let token2 = '';
  let rateToken = '';
  let concToken1 = '';
  let concToken2 = '';

  function signUser(user: { id: string; email: string; role: UserRole; name: string }): string {
    return jwt.sign(
      { sub: user.id, email: user.email, role: user.role, name: user.name },
      env.JWT_SECRET,
      { expiresIn: '1h' },
    );
  }

  beforeAll(async () => {
    await cleanup();

    const ind = await prisma.team.findUniqueOrThrow({ where: { code: 'IND' } });
    const aus = await prisma.team.findUniqueOrThrow({ where: { code: 'AUS' } });

    const passwordHash = await bcrypt.hash('Phase8Pass123!', 10);
    const u1 = await prisma.user.create({
      data: { email: USER_1_EMAIL, passwordHash, name: 'Chat Fan One', role: UserRole.USER },
    });
    const u2 = await prisma.user.create({
      data: { email: USER_2_EMAIL, passwordHash, name: 'Chat Fan Two', role: UserRole.USER },
    });
    const uRate = await prisma.user.create({
      data: { email: RATE_USER_EMAIL, passwordHash, name: 'Rate Test Fan', role: UserRole.USER },
    });
    const uConc1 = await prisma.user.create({
      data: { email: CONC_1_EMAIL, passwordHash, name: 'Concurrent One', role: UserRole.USER },
    });
    const uConc2 = await prisma.user.create({
      data: { email: CONC_2_EMAIL, passwordHash, name: 'Concurrent Two', role: UserRole.USER },
    });

    token1 = signUser(u1);
    token2 = signUser(u2);
    rateToken = signUser(uRate);
    concToken1 = signUser(uConc1);
    concToken2 = signUser(uConc2);

    await prisma.match.create({
      data: {
        id: TEST_MATCH_ID,
        title: 'Phase 8 Chat Test Match',
        venue: 'Test Ground',
        teamAId: ind.id,
        teamBId: aus.id,
        status: MatchStatus.LIVE,
      },
    });
    await prisma.match.create({
      data: {
        id: OTHER_MATCH_ID,
        title: 'Second chat rate-limit scope',
        venue: 'Test Ground',
        teamAId: ind.id,
        teamBId: aus.id,
        status: MatchStatus.LIVE,
      },
    });
  });

  afterEach(() => {
    resetModerationChecker();
  });

  afterAll(async () => {
    resetModerationChecker();
    await cleanup();
    await prisma.$disconnect();
  });

  it('requires authentication and validates message length', async () => {
    const unauth = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/chat`)
      .send({ text: 'Hello!' });
    expect(unauth.status).toBe(401);

    const empty = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token1}`)
      .send({ text: '   ' });
    expect(empty.status).toBe(400);

    const tooLong = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token1}`)
      .send({ text: 'x'.repeat(501) });
    expect(tooLong.status).toBe(400);
  });

  it('rejects abusive content with HTTP 422 without persisting or broadcasting', async () => {
    setModerationChecker(async () => ({
      status: 'REJECTED',
      allowed: false,
      reason: 'Contains abusive language.',
    }));

    const broadcasted: ChatMessageEventPayload[] = [];
    const unsubscribe = matchEventBus.subscribeMatch(TEST_MATCH_ID, (evt) => {
      if (evt.type === 'chat_message') broadcasted.push(evt);
    });

    try {
      const res = await request(app)
        .post(`/api/matches/${TEST_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token1}`)
        .send({ text: 'abusive placeholder message' });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('CONTENT_REJECTED');
      expect(broadcasted).toHaveLength(0);

      const count = await prisma.chatMessage.count({ where: { matchId: TEST_MATCH_ID } });
      expect(count).toBe(0);
    } finally {
      unsubscribe();
    }
  });

  it('fails closed with HTTP 503 when moderation service is unavailable', async () => {
    setModerationChecker(async () => ({
      status: 'UNAVAILABLE',
      allowed: false,
      reason: 'Moderation service timed out.',
    }));

    const res = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${token1}`)
      .send({ text: 'Great cover drive!' });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('MODERATION_UNAVAILABLE');

    const count = await prisma.chatMessage.count({ where: { matchId: TEST_MATCH_ID } });
    expect(count).toBe(0);
  });

  it('persists approved messages, sanitizes control chars, broadcasts over event bus, and serves ordered history', async () => {
    setModerationChecker(async () => ({
      status: 'APPROVED',
      allowed: true,
      reason: null,
    }));

    const broadcasted: ChatMessageEventPayload[] = [];
    const unsubscribe = matchEventBus.subscribeMatch(TEST_MATCH_ID, (evt) => {
      if (evt.type === 'chat_message') broadcasted.push(evt);
    });

    try {
      const r1 = await request(app)
        .post(`/api/matches/${TEST_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token1}`)
        .send({ text: 'What a shot!\u0007' });

      expect(r1.status).toBe(201);
      expect(r1.body.message.text).toBe('What a shot!');
      expect(r1.body.message.userName).toBe('Chat Fan One');

      const r2 = await request(app)
        .post(`/api/matches/${TEST_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${token2}`)
        .send({ text: 'Straight back past the bowler!' });

      expect(r2.status).toBe(201);
      expect(broadcasted.map((e) => e.message.text)).toEqual([
        'What a shot!',
        'Straight back past the bowler!',
      ]);

      const history = await request(app).get(`/api/matches/${TEST_MATCH_ID}/chat?limit=10`);
      expect(history.status).toBe(200);
      expect(
        (history.body.messages as Array<{ text: string }>).map((m) => m.text),
      ).toEqual(['What a shot!', 'Straight back past the bowler!']);
    } finally {
      unsubscribe();
    }
  });

  it('enforces max 5 messages per 10 seconds per user with HTTP 429', async () => {
    setModerationChecker(async () => ({
      status: 'APPROVED',
      allowed: true,
      reason: null,
    }));

    for (let i = 1; i <= 5; i += 1) {
      const res = await request(app)
        .post(`/api/matches/${TEST_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${rateToken}`)
        .send({ text: `Cheer #${i}` });
      expect(res.status).toBe(201);
    }

    const sixth = await request(app)
      .post(`/api/matches/${TEST_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${rateToken}`)
      .send({ text: 'Cheer #6 (should be limited)' });

    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('RATE_LIMITED');

    const otherMatch = await request(app)
      .post(`/api/matches/${OTHER_MATCH_ID}/chat`)
      .set('Authorization', `Bearer ${rateToken}`)
      .send({ text: 'A separate match has its own chat limit.' });
    expect(otherMatch.status).toBe(201);
  });

  it('handles concurrent approved messages from multiple users cleanly', async () => {
    setModerationChecker(async () => ({
      status: 'APPROVED',
      allowed: true,
      reason: null,
    }));

    const responses = await Promise.all([
      request(app)
        .post(`/api/matches/${TEST_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${concToken1}`)
        .send({ text: 'Concurrent A' }),
      request(app)
        .post(`/api/matches/${TEST_MATCH_ID}/chat`)
        .set('Authorization', `Bearer ${concToken2}`)
        .send({ text: 'Concurrent B' }),
    ]);

    expect(responses.every((r) => r.status === 201)).toBe(true);
    const ids = new Set(responses.map((r) => r.body.message.id as string));
    expect(ids.size).toBe(2);
  });
});
