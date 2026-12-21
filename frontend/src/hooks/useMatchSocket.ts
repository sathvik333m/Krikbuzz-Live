import { useEffect, useRef } from 'react';
import { MatchWebSocketClient } from '../lib/wsClient';
import type { BallEvent, MatchStateEvent } from '../lib/wsClient';
import { useConnectionStore } from '../stores/connectionStore';

interface UseMatchSocketOptions {
  matchId: string | null;
  initialSince?: number;
  onBall?: (ball: BallEvent) => void;
  onMatchState?: (event: MatchStateEvent) => void;
}

export function useMatchSocket({
  matchId,
  initialSince = 0,
  onBall,
  onMatchState,
}: UseMatchSocketOptions): void {
  const setStatus = useConnectionStore((s) => s.setStatus);
  const onBallRef = useRef(onBall);
  const onMatchStateRef = useRef(onMatchState);

  onBallRef.current = onBall;
  onMatchStateRef.current = onMatchState;

  useEffect(() => {
    if (!matchId) {
      return;
    }

    const client = new MatchWebSocketClient({
      matchId,
      initialSince,
      onBall: (ball) => onBallRef.current?.(ball),
      onMatchState: (event) => onMatchStateRef.current?.(event),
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
