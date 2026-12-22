import type { Request, Response, NextFunction } from 'express';
import type { MatchIdParams } from '../matches/matches.schema.js';
import type { AskQuestionInput } from './ask.schema.js';
import { askTheMatch } from './ask.service.js';
import { getMatchSummaries } from './summary.service.js';

export async function askMatch(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as MatchIdParams;
    const { question } = req.body as AskQuestionInput;
    const result = await askTheMatch(id, question);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function listSummaries(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as MatchIdParams;
    const result = await getMatchSummaries(id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
