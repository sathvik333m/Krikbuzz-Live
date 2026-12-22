import type { Request, Response, NextFunction } from 'express';
import { UnauthorizedError } from '../../shared/errors.js';
import { changeUserPassword, loginUser, signupUser } from './auth.service.js';
import type { ChangePasswordInput, LoginInput, SignupInput } from './auth.schema.js';

export async function signup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await signupUser(req.body as SignupInput);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function login(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await loginUser(req.body as LoginInput);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function changePassword(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) throw new UnauthorizedError();
    await changeUserPassword(req.user.id, req.body as ChangePasswordInput);
    res.status(200).json({ message: 'Password changed successfully' });
  } catch (err) {
    next(err);
  }
}
