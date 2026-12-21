import type { Request, Response, NextFunction } from 'express';
import { loginUser, signupUser } from './auth.service.js';
import type { LoginInput, SignupInput } from './auth.schema.js';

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
