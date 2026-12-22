import { useEffect, useRef } from 'react';
import { MatchWebSocketClient } from '../lib/wsClient';
import type {
  BallEvent,
  ChatMessageWsPayload,
  CommentaryEvent,
  InningsSummaryEvent,
  LeaderboardUpdateEvent,
  MatchStateEvent,
} from '../lib/wsClient';
import { useConnectionStore } from '../stores/connectionStore';

interface UseMatchSocketOptions {
  matchId: string | null;
  initialSince?: number;
  onBall?: (ball: BallEvent) => void;
  onMatchState?: (event: MatchStateEvent) => void;
  onLeaderboardUpdate?: (event: LeaderboardUpdateEvent) => void;
  onChatMessage?: (message: ChatMessageWsPayload) => void;
  onCommentary?: (event: CommentaryEvent) => void;
  onInningsSummary?: (event: InningsSummaryEvent) => void;
}

export function useMatchSocket({
  matchId,
  initialSince = 0,
  onBall,
  onMatchState,
  onLeaderboardUpdate,
  onChatMessage,
  onCommentary,
  onInningsSummary,
}: UseMatchSocketOptions): void {
  const setStatus = useConnectionStore((s) => s.setStatus);
  const onBallRef = useRef(onBall);
  const onMatchStateRef = useRef(onMatchState);
  const onLeaderboardRef = useRef(onLeaderboardUpdate);
  const onChatRef = useRef(onChatMessage);
  const onCommentaryRef = useRef(onCommentary);
  const onSummaryRef = useRef(onInningsSummary);

  onBallRef.current = onBall;
  onMatchStateRef.current = onMatchState;
  onLeaderboardRef.current = onLeaderboardUpdate;
  onChatRef.current = onChatMessage;
  onCommentaryRef.current = onCommentary;
  onSummaryRef.current = onInningsSummary;

  useEffect(() => {
    if (!matchId) {
      return;
    }

    const client = new MatchWebSocketClient({
      matchId,
      initialSince,
      onBall: (ball) => onBallRef.current?.(ball),
      onMatchState: (event) => onMatchStateRef.current?.(event),
      onLeaderboardUpdate: (event) => onLeaderboardRef.current?.(event),
      onChatMessage: (message) => onChatRef.current?.(message),
      onCommentary: (event) => onCommentaryRef.current?.(event),
      onInningsSummary: (event) => onSummaryRef.current?.(event),
      onStatusChange: (status) => setStatus(status),
    });

    const handleOnline = () => client.connect();
    const handleOffline = () => setStatus('offline');

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    client.connect();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      client.disconnect();
    };
  }, [matchId, initialSince, setStatus]);
}
