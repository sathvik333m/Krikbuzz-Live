import { apiRequest } from './api';
import type { ConnectionStatus } from '../stores/connectionStore';

export interface BallEvent {
  type: 'ball';
  matchId: string;
  edition: number;
  seq: number;
  replay?: boolean;
  inningsNumber: 1 | 2;
  overNumber: number;
  ballInOver: number;
  overDisplay: string;
  isLegal: boolean;
  batter: { id: string; name: string };
  bowler: { id: string; name: string };
  batterRuns: number;
  extraType: 'NONE' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';
  extraRuns: number;
  totalRuns: number;
  isWicket: boolean;
  dismissalType: string;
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

export interface MatchStateEvent {
  type: 'match_state';
  matchId: string;
  edition: number;
  status: 'SCHEDULED' | 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED';
  currentInningsNumber: 1 | 2;
  targetRuns: number | null;
  resultSummary: string | null;
}

export interface LeaderboardUpdateEvent {
  type: 'leaderboard_update';
  matchId: string;
  edition: number;
  inningsNumber: 1 | 2;
  settledOver: number;
}

export interface ChatMessageWsPayload {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface ChatMessageEvent {
  type: 'chat_message';
  matchId: string;
  message: ChatMessageWsPayload;
}

export interface CommentaryEvent {
  type: 'commentary';
  matchId: string;
  seq: number;
  content: string;
  status: 'COMPLETED';
}

export interface InningsSummaryEvent {
  type: 'innings_summary';
  matchId: string;
  inningsId: string;
  inningsNumber: 1 | 2;
  highlights: string[];
  content: string;
}

export type MatchWsEvent =
  | BallEvent
  | MatchStateEvent
  | LeaderboardUpdateEvent
  | ChatMessageEvent
  | CommentaryEvent
  | InningsSummaryEvent;

export interface MatchWebSocketClientOptions {
  matchId: string;
  initialSince?: number;
  wsBaseUrl?: string;
  maxReconnectDelayMs?: number;
  onBall?: (ball: BallEvent) => void;
  onMatchState?: (event: MatchStateEvent) => void;
  onLeaderboardUpdate?: (event: LeaderboardUpdateEvent) => void;
  onChatMessage?: (message: ChatMessageWsPayload) => void;
  onCommentary?: (event: CommentaryEvent) => void;
  onInningsSummary?: (event: InningsSummaryEvent) => void;
  onStatusChange?: (status: ConnectionStatus) => void;
  onError?: (error: Error) => void;
}

function resolveDefaultWsBaseUrl(): string {
  const envUrl = import.meta.env.VITE_WS_URL as string | undefined;
  if (envUrl) {
    return envUrl.replace(/\/$/, '');
  }
  if (typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
  }
  return 'ws://localhost:4000/ws';
}

export class MatchWebSocketClient {
  private readonly matchId: string;
  private readonly wsBaseUrl: string;
  private readonly maxReconnectDelayMs: number;
  private readonly onBall?: (ball: BallEvent) => void;
  private readonly onMatchState?: (event: MatchStateEvent) => void;
  private readonly onLeaderboardUpdate?: (event: LeaderboardUpdateEvent) => void;
  private readonly onChatMessage?: (message: ChatMessageWsPayload) => void;
  private readonly onCommentary?: (event: CommentaryEvent) => void;
  private readonly onInningsSummary?: (event: InningsSummaryEvent) => void;
  private readonly onStatusChange?: (status: ConnectionStatus) => void;
  private readonly onError?: (error: Error) => void;

  private ws: WebSocket | null = null;
  private lastSeq: number;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private intentionallyClosed = false;
  private gapRecoveryInFlight = false;
  private pendingWhileRecovering: BallEvent[] = [];

  constructor(options: MatchWebSocketClientOptions) {
    this.matchId = options.matchId;
    this.lastSeq = options.initialSince ?? 0;
    this.wsBaseUrl = (options.wsBaseUrl ?? resolveDefaultWsBaseUrl()).replace(/\/$/, '');
    this.maxReconnectDelayMs = options.maxReconnectDelayMs ?? 15_000;
    this.onBall = options.onBall;
    this.onMatchState = options.onMatchState;
    this.onLeaderboardUpdate = options.onLeaderboardUpdate;
    this.onChatMessage = options.onChatMessage;
    this.onCommentary = options.onCommentary;
    this.onInningsSummary = options.onInningsSummary;
    this.onStatusChange = options.onStatusChange;
    this.onError = options.onError;
  }

  public getLastSeq(): number {
    return this.lastSeq;
  }

  public connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.intentionallyClosed = false;
    this.clearReconnectTimer();

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.onStatusChange?.('offline');
      return;
    }

    this.onStatusChange?.(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    const url = `${this.wsBaseUrl}?matchId=${encodeURIComponent(this.matchId)}&since=${this.lastSeq}`;
    const socket = new WebSocket(url);
    this.ws = socket;

    socket.addEventListener('open', this.handleOpen);
    socket.addEventListener('message', this.handleMessage);
    socket.addEventListener('close', this.handleClose);
    socket.addEventListener('error', this.handleSocketError);
  }

  public disconnect(): void {
    this.intentionallyClosed = true;
    this.clearReconnectTimer();
    this.pendingWhileRecovering = [];

    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      socket.removeEventListener('open', this.handleOpen);
      socket.removeEventListener('message', this.handleMessage);
      socket.removeEventListener('close', this.handleClose);
      socket.removeEventListener('error', this.handleSocketError);
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close(1000, 'Client disconnect');
      }
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private readonly handleOpen = (): void => {
    this.reconnectAttempts = 0;
    this.onStatusChange?.('connected');
  };

  private readonly handleMessage = (event: MessageEvent): void => {
    let parsed: MatchWsEvent;
    try {
      parsed = JSON.parse(String(event.data)) as MatchWsEvent;
    } catch {
      this.onError?.(new Error('Received malformed WebSocket message'));
      return;
    }

    if (parsed.type === 'ball') {
      this.processBall(parsed);
      return;
    }

    if (parsed.type === 'match_state') {
      this.onMatchState?.(parsed);
      return;
    }

    if (parsed.type === 'leaderboard_update') {
      this.onLeaderboardUpdate?.(parsed);
      return;
    }

    if (parsed.type === 'chat_message') {
      this.onChatMessage?.(parsed.message);
      return;
    }

    if (parsed.type === 'commentary') {
      this.onCommentary?.(parsed);
      return;
    }

    if (parsed.type === 'innings_summary') {
      this.onInningsSummary?.(parsed);
    }
  };

  private processBall(ball: BallEvent): void {
    // Ignore duplicates and stale events
    if (ball.seq <= this.lastSeq) {
      return;
    }

    // If gap recovery is in progress, buffer incoming balls to maintain strict order
    if (this.gapRecoveryInFlight) {
      this.pendingWhileRecovering.push(ball);
      return;
    }

    // Detect missing sequence gap
    if (ball.seq > this.lastSeq + 1) {
      this.pendingWhileRecovering.push(ball);
      void this.recoverGap();
      return;
    }

    this.lastSeq = ball.seq;
    this.onBall?.(ball);
  }

  private async recoverGap(): Promise<void> {
    if (this.gapRecoveryInFlight) {
      return;
    }
    this.gapRecoveryInFlight = true;

    try {
      const response = await apiRequest<{ matchId: string; since: number; lastSeq: number; balls: BallEvent[] }>(
        `/api/matches/${encodeURIComponent(this.matchId)}/balls?since=${this.lastSeq}`,
      );

      const combined = [...response.balls, ...this.pendingWhileRecovering].sort(
        (a, b) => a.seq - b.seq,
      );
      this.pendingWhileRecovering = [];

      for (const ball of combined) {
        if (ball.seq <= this.lastSeq) {
          continue;
        }
        this.lastSeq = ball.seq;
        this.onBall?.(ball);
      }
    } catch (err) {
      this.onError?.(err instanceof Error ? err : new Error('Gap recovery failed'));
      // Fallback: flush pending sorted so UI can continue and reconnect catches up later
      const fallback = this.pendingWhileRecovering.sort((a, b) => a.seq - b.seq);
      this.pendingWhileRecovering = [];
      for (const ball of fallback) {
        if (ball.seq <= this.lastSeq) continue;
        this.lastSeq = ball.seq;
        this.onBall?.(ball);
      }
    } finally {
      this.gapRecoveryInFlight = false;
    }
  }

  private readonly handleClose = (event: CloseEvent): void => {
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      socket.removeEventListener('open', this.handleOpen);
      socket.removeEventListener('message', this.handleMessage);
      socket.removeEventListener('close', this.handleClose);
      socket.removeEventListener('error', this.handleSocketError);
    }

    if (this.intentionallyClosed || event.code === 1000 || event.code === 4000 || event.code === 4004) {
      this.onStatusChange?.('offline');
      return;
    }

    this.scheduleReconnect();
  };

  private readonly handleSocketError = (): void => {
    this.onError?.(new Error('WebSocket connection error'));
  };

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    if (this.intentionallyClosed) {
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.onStatusChange?.('offline');
      return;
    }

    this.onStatusChange?.('reconnecting');
    const baseDelay = Math.min(
      this.maxReconnectDelayMs,
      500 * Math.pow(2, this.reconnectAttempts),
    );
    const jitter = Math.floor(Math.random() * 250);
    const delay = Math.min(this.maxReconnectDelayMs, baseDelay + jitter);
    this.reconnectAttempts += 1;

    this.reconnectTimer = window.setTimeout(() => {
      this.connect();
    }, delay);
  }
}
