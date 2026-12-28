import type { Request, Response, NextFunction } from 'express';
import {
  getMatchBallsSince,
  getMatchDetail,
  listMatches,
  recordDelivery,
} from './matches.service.js';
import type { BallsQuery, MatchIdParams, SimulateBody } from './matches.schema.js';
import { demoSimulator } from '../simulator/simulator.service.js';
import { OutcomeGenerator } from '../simulator/outcome-generator.js';

const manualFallbackGenerator = new OutcomeGenerator();

export async function getMatches(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await listMatches();
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getMatch(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params as MatchIdParams;
    const result = await getMatchDetail(id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getMatchBalls(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params as MatchIdParams;
    const { since } = (req.validatedQuery ?? {}) as unknown as BallsQuery;
    const result = await getMatchBallsSince(id, since ?? 0, (req.validatedQuery as BallsQuery).edition);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function simulateMatch(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params as MatchIdParams;
    const body = (req.body ?? {}) as SimulateBody;

    if (body.action === 'status') {
      res.status(200).json({ simulator: demoSimulator.getStatus() });
      return;
    }

    if (body.action === 'start_simulator') {
      const started = demoSimulator.start();
      res.status(started ? 200 : 200).json({
        started,
        alreadyRunning: !started,
        message: started
          ? 'Demo simulator started'
          : 'Demo simulator is already running',
        simulator: demoSimulator.getStatus(),
      });
      return;
    }

    if (body.action === 'stop_simulator') {
      const stopped = demoSimulator.stop();
      res.status(200).json({
        stopped,
        message: stopped
          ? 'Demo simulator stopped'
          : 'Demo simulator is not running',
        simulator: demoSimulator.getStatus(),
      });
      return;
    }

    const hasExplicitDelivery =
      body.batterRuns !== undefined ||
      body.extraType !== undefined ||
      body.extraRuns !== undefined ||
      body.isWicket !== undefined ||
      body.dismissalType !== undefined;

    const deliveryInput = hasExplicitDelivery
      ? {
          batterRuns: body.batterRuns,
          extraType: body.extraType,
          extraRuns: body.extraRuns,
          isWicket: body.isWicket,
          dismissalType: body.dismissalType,
          dismissedPlayerId: body.dismissedPlayerId,
          fielderId: body.fielderId,
          nextBowlerId: body.nextBowlerId,
        }
      : manualFallbackGenerator.nextDelivery();

    const result = await recordDelivery(id, deliveryInput);

    res.status(201).json({
      ...result.ball,
      matchStatus: result.matchStatus,
      events: result.events,
    });
  } catch (err) {
    next(err);
  }
}
