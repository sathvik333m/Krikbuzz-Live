import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  ballsQuerySchema,
  matchIdParamsSchema,
  simulateBodySchema,
} from './matches.schema.js';
import {
  getMatch,
  getMatchBalls,
  getMatches,
  simulateMatch,
} from './matches.controller.js';

export const matchesRouter = Router();

matchesRouter.get('/', getMatches);
matchesRouter.get('/:id', validate({ params: matchIdParamsSchema }), getMatch);
matchesRouter.get(
  '/:id/balls',
  validate({ params: matchIdParamsSchema, query: ballsQuerySchema }),
  getMatchBalls,
);
matchesRouter.post(
  '/:id/simulate',
  requireAuth,
  requireRole(UserRole.ADMIN),
  validate({ params: matchIdParamsSchema, body: simulateBodySchema }),
  simulateMatch,
);
