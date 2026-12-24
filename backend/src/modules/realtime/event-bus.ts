import { EventEmitter } from 'node:events';
import type { DismissalType, ExtraType, MatchStatus } from '../cricket-engine/index.js';

export interface BallEventPayload {
  type: 'ball';
  matchId: string;
  edition: number;
  seq: number;
  inningsNumber: 1 | 2;
  overNumber: number;
  ballInOver: number;
  overDisplay: string;
  isLegal: boolean;
  batter: { id: string; name: string };
  bowler: { id: string; name: string };
  batterRuns: number;
  extraType: ExtraType;
  extraRuns: number;
  totalRuns: number;
  isWicket: boolean;
  dismissalType: DismissalType;
  score: {
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    crr: number;
    rrr: number | null;
  };
  commentary?: string;
  createdAt: string;
}

export interface MatchStateEventPayload {
  type: 'match_state';
  matchId: string;
  edition: number;
  status: MatchStatus;
  currentInningsNumber: 1 | 2;
  targetRuns: number | null;
  resultSummary: string | null;
}

export interface LeaderboardUpdateEventPayload {
  type: 'leaderboard_update';
  matchId: string;
  edition: number;
  inningsNumber: 1 | 2;
  settledOver: number;
}

export interface ChatMessageEventPayload {
  type: 'chat_message';
  matchId: string;
  message: {
    id: string;
    matchId: string;
    userId: string;
    userName: string;
    text: string;
    createdAt: string;
  };
}

export interface CommentaryEventPayload {
  type: 'commentary';
  matchId: string;
  seq: number;
  content: string;
  status: 'COMPLETED';
}

export interface InningsSummaryEventPayload {
  type: 'innings_summary';
  matchId: string;
  inningsId: string;
  inningsNumber: 1 | 2;
  highlights: string[];
  content: string;
}

export type MatchDomainEvent =
  | BallEventPayload
  | MatchStateEventPayload
  | LeaderboardUpdateEventPayload
  | ChatMessageEventPayload
  | CommentaryEventPayload
  | InningsSummaryEventPayload;

export class MatchEventBus extends EventEmitter {
  public publish(event: MatchDomainEvent): void {
    this.emit('local_event', event);
    this.publishRemote(event);
  }

  /** Redis-delivered events reach local listeners without being published back. */
  public publishRemote(event: MatchDomainEvent): void {
    this.emit('match_event', event);
    this.emit(`match:${event.matchId}`, event);
  }

  public subscribeLocal(listener: (event: MatchDomainEvent) => void): () => void {
    this.on('local_event', listener);
    return () => this.off('local_event', listener);
  }

  public subscribeAll(listener: (event: MatchDomainEvent) => void): () => void {
    this.on('match_event', listener);
    return () => {
      this.off('match_event', listener);
    };
  }

  public subscribeMatch(matchId: string, listener: (event: MatchDomainEvent) => void): () => void {
    const channel = `match:${matchId}`;
    this.on(channel, listener);
    return () => {
      this.off(channel, listener);
    };
  }
}

export const matchEventBus = new MatchEventBus();
