import 'dotenv/config';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import request from 'supertest';
import { UserRole } from '@prisma/client';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/db/prisma.js';
import { requireAuth, requireRole } from '../src/middleware/auth.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const FAN_EMAIL = 'auth-test-fan@krikbuzz.live';
const FAN_PASSWORD = '12345678';
const ADMIN_EMAIL = 'auth-test-admin@krikbuzz.live';
const ADMIN_PASSWORD = 'AdminPassword123!';

async function cleanupAuthTestUsers(): Promise<void> {
  await prisma.user.deleteMany({
    where: { email: { in: [FAN_EMAIL, ADMIN_EMAIL] } },
  });
}

describe('Authentication and role-based authorization', () => {
  const app = createApp();
  let fanToken = '';
  let adminToken = '';

  // Dedicated Express app to test requireAuth / requireRole directly on an admin route
  const rbacApp = express();
  rbacApp.use(express.json());
  rbacApp.post('/admin-action', requireAuth, requireRole(UserRole.ADMIN), (req, res) => {
    res.status(200).json({ ok: true, actorRole: req.user?.role });
  });
  rbacApp.use(errorHandler);

  beforeAll(async () => {
    await cleanupAuthTestUsers();

    // Seed an isolated test admin directly in DB (cannot be created via public signup)
    const adminHash = await bcrypt.hash(ADMIN_PASSWORD, 10);
    await prisma.user.create({
      data: {
        email: ADMIN_EMAIL,
        passwordHash: adminHash,
        name: 'Auth Test Admin',
        role: UserRole.ADMIN,
      },
    });
  });

  afterAll(async () => {
    await cleanupAuthTestUsers();
    await prisma.$disconnect();
  });

  it('rejects weak passwords and invalid signup payloads with 400', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: 'not-an-email',
      password: 'short',
      name: 'A',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('signs up a new fan, returns { token, user }, hides passwordHash, and ignores role elevation', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: FAN_EMAIL,
      password: FAN_PASSWORD,
      name: 'Test Fan',
      role: 'ADMIN', // Attempted self-elevation must be ignored
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      email: FAN_EMAIL,
      name: 'Test Fan',
      role: 'USER',
    });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.password).toBeUndefined();
    fanToken = res.body.token as string;
  });

  it('rejects duplicate signup with 409 CONFLICT', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: FAN_EMAIL,
      password: FAN_PASSWORD,
      name: 'Duplicate Fan',
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_EXISTS');
  });

  it('logs in successfully and returns { token, user } without passwordHash', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: FAN_EMAIL,
      password: FAN_PASSWORD,
    });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user.email).toBe(FAN_EMAIL);
    expect(res.body.user.passwordHash).toBeUndefined();

    const adminLogin = await request(app).post('/api/auth/login').send({
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('ADMIN');
    adminToken = adminLogin.body.token as string;
  });

  it('rejects login with incorrect password with 401', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: FAN_EMAIL,
      password: 'WrongPassword999!',
    });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('changes password only after verifying the current password', async () => {
    const rejected = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ currentPassword: 'incorrect', newPassword: 'NewFanPass123' });
    expect(rejected.status).toBe(401);
    expect(rejected.body.error.code).toBe('INVALID_CREDENTIALS');

    const changed = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ currentPassword: FAN_PASSWORD, newPassword: 'NewFanPass123' });
    expect(changed.status).toBe(200);
    expect(changed.body.message).toBe('Password changed successfully');

    const oldLogin = await request(app).post('/api/auth/login').send({ email: FAN_EMAIL, password: FAN_PASSWORD });
    const newLogin = await request(app).post('/api/auth/login').send({ email: FAN_EMAIL, password: 'NewFanPass123' });
    expect(oldLogin.status).toBe(401);
    expect(newLogin.status).toBe(200);

    const restored = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ currentPassword: 'NewFanPass123', newPassword: FAN_PASSWORD });
    expect(restored.status).toBe(200);
  });

  it('rejects missing token with 401 UNAUTHORIZED', async () => {
    const res = await request(rbacApp).post('/admin-action');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects invalid token with 401 INVALID_TOKEN', async () => {
    const res = await request(rbacApp)
      .post('/admin-action')
      .set('Authorization', 'Bearer not.a.valid.jwt');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('rejects expired token with 401 TOKEN_EXPIRED', async () => {
    const expiredToken = jwt.sign(
      { sub: 'u1', email: FAN_EMAIL, role: UserRole.ADMIN, name: 'Expired' },
      env.JWT_SECRET,
      { expiresIn: -10 },
    );

    const res = await request(rbacApp)
      .post('/admin-action')
      .set('Authorization', `Bearer ${expiredToken}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('forbids fan (USER) from calling admin action with 403 FORBIDDEN', async () => {
    const res = await request(rbacApp)
      .post('/admin-action')
      .set('Authorization', `Bearer ${fanToken}`);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('authorizes admin (ADMIN) to call admin action with 200 OK', async () => {
    const res = await request(rbacApp)
      .post('/admin-action')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, actorRole: 'ADMIN' });
  });

  it('rate limits repeated auth requests with 429 RATE_LIMITED', async () => {
    const limitedApp = express();
    limitedApp.use(
      '/limited',
      createRateLimiter({ windowMs: 60_000, max: 2, keyPrefix: 'test-auth' }),
      (_req, res) => {
        res.status(200).json({ ok: true });
      },
    );
    limitedApp.use(errorHandler);

    expect((await request(limitedApp).post('/limited')).status).toBe(200);
    expect((await request(limitedApp).post('/limited')).status).toBe(200);
    const blocked = await request(limitedApp).post('/limited');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });
});
