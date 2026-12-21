import type { Request, Response, NextFunction } from 'express';
import { UnauthorizedError } from '../../shared/errors.js';
import type { MatchIdParams } from '../matches/matches.schema.js';
import type { ChatHistoryQuery, CreateChatMessageInput } from './chat.schema.js';
import { getChatHistory, postChatMessage } from './chat.service.js';

export async function createChat(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    const { id } = req.params as MatchIdParams;
    const { text } = req.body as CreateChatMessageInput;
    const result = await postChatMessage(id, req.user, text);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function listChat(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { id } = req.params as MatchIdParams;
    const { limit } = (req.validatedQuery ?? {}) as unknown as ChatHistoryQuery;
    const result = await getChatHistory(id, limit ?? 50);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
