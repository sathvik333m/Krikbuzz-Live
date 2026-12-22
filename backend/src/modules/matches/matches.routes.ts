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
import {
  createPrediction,
  getMatchLeaderboard,
  getMyPredictions,
} from '../predictions/predictions.controller.js';
import { submitPredictionSchema } from '../predictions/predictions.schema.js';
import { chatRateLimiter, askRateLimiter } from '../../middleware/rateLimit.js';
import { createChat, listChat } from '../chat/chat.controller.js';
import {
  chatHistoryQuerySchema,
  createChatMessageSchema,
} from '../chat/chat.schema.js';
import { askMatch, listSummaries } from '../ai/ai.controller.js';
import { askQuestionSchema } from '../ai/ask.schema.js';

export const matchesRouter = Router();

matchesRouter.get('/', getMatches);
matchesRouter.get('/:id', validate({ params: matchIdParamsSchema }), getMatch);
matchesRouter.get(
  '/:id/balls',
  validate({ params: matchIdParamsSchema, query: ballsQuerySchema }),
  getMatchBalls,
);
matchesRouter.post(
  '/:id/predictions',
  requireAuth,
  validate({ params: matchIdParamsSchema, body: submitPredictionSchema }),
  createPrediction,
);
matchesRouter.get(
  '/:id/predictions/me',
  requireAuth,
  validate({ params: matchIdParamsSchema }),
  getMyPredictions,
);
matchesRouter.get(
  '/:id/leaderboard',
  validate({ params: matchIdParamsSchema }),
  getMatchLeaderboard,
);
matchesRouter.get(
  '/:id/chat',
  validate({ params: matchIdParamsSchema, query: chatHistoryQuerySchema }),
  listChat,
);
matchesRouter.post(
  '/:id/chat',
  requireAuth,
  chatRateLimiter,
  validate({ params: matchIdParamsSchema, body: createChatMessageSchema }),
  createChat,
);
matchesRouter.post(
  '/:id/ask',
  askRateLimiter,
  validate({ params: matchIdParamsSchema, body: askQuestionSchema }),
  askMatch,
);
matchesRouter.get(
  '/:id/summaries',
  validate({ params: matchIdParamsSchema }),
  listSummaries,
);
matchesRouter.post(
  '/:id/simulate',
  requireAuth,
  requireRole(UserRole.ADMIN),
  validate({ params: matchIdParamsSchema, body: simulateBodySchema }),
  simulateMatch,
);
