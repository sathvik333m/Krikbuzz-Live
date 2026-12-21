import type { Request, Response, NextFunction } from 'express';
import { UnauthorizedError } from '../../shared/errors.js';
import type { MatchIdParams } from '../matches/matches.schema.js';
import type { SubmitPredictionInput } from './predictions.schema.js';
import {
  getLeaderboard,
  getUserPredictions,
  submitPrediction,
} from './predictions.service.js';

export async function createPrediction(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    const { id } = req.params as MatchIdParams;
    const result = await submitPrediction(id, req.user.id, req.body as SubmitPredictionInput);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getMatchLeaderboard(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as MatchIdParams;
    const result = await getLeaderboard(id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getMyPredictions(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    const { id } = req.params as MatchIdParams;
    const result = await getUserPredictions(id, req.user.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
