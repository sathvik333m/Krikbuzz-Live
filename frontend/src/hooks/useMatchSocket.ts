import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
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
import type { ConnectionStatus } from '../stores/connectionStore';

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

interface SocketListener {
  onBallRef: MutableRefObject<UseMatchSocketOptions['onBall']>;
  onMatchStateRef: MutableRefObject<UseMatchSocketOptions['onMatchState']>;
  onLeaderboardRef: MutableRefObject<UseMatchSocketOptions['onLeaderboardUpdate']>;
  onChatRef: MutableRefObject<UseMatchSocketOptions['onChatMessage']>;
  onCommentaryRef: MutableRefObject<UseMatchSocketOptions['onCommentary']>;
  onSummaryRef: MutableRefObject<UseMatchSocketOptions['onInningsSummary']>;
  setStatus: (status: ConnectionStatus) => void;
}

interface SharedSocket {
  client: MatchWebSocketClient;
  listeners: Set<SocketListener>;
  onOnline: () => void;
  onOffline: () => void;
}

const sharedSockets = new Map<string, SharedSocket>();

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
  const initialSinceRef = useRef(initialSince);
  initialSinceRef.current = initialSince;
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

    const listener: SocketListener = {
      onBallRef,
      onMatchStateRef,
      onLeaderboardRef,
      onChatRef,
      onCommentaryRef,
      onSummaryRef,
      setStatus,
    };
    let shared = sharedSockets.get(matchId);
    if (!shared) {
      const listeners = new Set<SocketListener>();
      const notify = (callback: (subscriber: SocketListener) => void) => {
        for (const subscriber of listeners) callback(subscriber);
      };
      const client = new MatchWebSocketClient({
        matchId,
        initialSince: initialSinceRef.current,
        onBall: (ball) => notify((subscriber) => subscriber.onBallRef.current?.(ball)),
        onMatchState: (event) => notify((subscriber) => subscriber.onMatchStateRef.current?.(event)),
        onLeaderboardUpdate: (event) => notify((subscriber) => subscriber.onLeaderboardRef.current?.(event)),
        onChatMessage: (message) => notify((subscriber) => subscriber.onChatRef.current?.(message)),
        onCommentary: (event) => notify((subscriber) => subscriber.onCommentaryRef.current?.(event)),
        onInningsSummary: (event) => notify((subscriber) => subscriber.onSummaryRef.current?.(event)),
        onStatusChange: (status) => notify((subscriber) => subscriber.setStatus(status)),
      });
      const onOnline = () => client.connect();
      const onOffline = () => notify((subscriber) => subscriber.setStatus('offline'));
      shared = { client, listeners, onOnline, onOffline };
      sharedSockets.set(matchId, shared);
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      client.connect();
    }
    shared.listeners.add(listener);

    return () => {
      shared?.listeners.delete(listener);
      if (shared && shared.listeners.size === 0) {
        window.removeEventListener('online', shared.onOnline);
        window.removeEventListener('offline', shared.onOffline);
        shared.client.disconnect();
        sharedSockets.delete(matchId);
      }
    };
  }, [matchId, setStatus]);
}
