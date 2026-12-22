import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { authRateLimiter } from '../../middleware/rateLimit.js';
import { requireAuth } from '../../middleware/auth.js';
import { changePasswordSchema, loginSchema, signupSchema } from './auth.schema.js';
import { changePassword, login, signup } from './auth.controller.js';

export const authRouter = Router();

authRouter.post('/signup', authRateLimiter, validate({ body: signupSchema }), signup);
authRouter.post('/login', authRateLimiter, validate({ body: loginSchema }), login);
authRouter.post('/change-password', requireAuth, authRateLimiter, validate({ body: changePasswordSchema }), changePassword);
