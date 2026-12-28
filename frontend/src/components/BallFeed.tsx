import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Radio, Sparkles } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { BallEvent, CommentaryEvent, InningsSummaryEvent } from '../lib/wsClient';
import { useMatchSocket } from '../hooks/useMatchSocket';
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, ErrorState, Skeleton } from './ui';
import { cn } from '../lib/cn';

interface BallFeedProps {
  matchId: string;
  onDelivery?: (ball: BallEvent) => void;
  visible?: boolean;
  edition?: number;
  initialSince?: number;
}

interface SummaryItem {
  id: string;
  inningsId: string;
  inningsNumber: number;
  highlights: string[];
}

function getBallOutcomeLabel(ball: BallEvent): { text: string; className: string } {
  if (ball.isWicket) {
    return { text: 'W', className: 'bg-ball-wicket text-white border-transparent' };
  }
  if (ball.extraType === 'WIDE') {
    return { text: `${ball.extraRuns}Wd`, className: 'bg-ball-extra/15 text-ball-extra border-ball-extra/40' };
  }
  if (ball.extraType === 'NO_BALL') {
    return {
      text: ball.batterRuns > 0 ? `${ball.batterRuns}+Nb` : 'Nb',
      className: 'bg-ball-extra/15 text-ball-extra border-ball-extra/40',
    };
  }
  if (ball.extraType === 'BYE') {
    return { text: `${ball.extraRuns}B`, className: 'bg-ball-extra/15 text-ball-extra border-ball-extra/40' };
  }
  if (ball.extraType === 'LEG_BYE') {
    return { text: `${ball.extraRuns}Lb`, className: 'bg-ball-extra/15 text-ball-extra border-ball-extra/40' };
  }
  if (ball.batterRuns === 4) {
    return { text: '4', className: 'bg-ball-four text-white border-transparent' };
  }
  if (ball.batterRuns === 6) {
    return { text: '6', className: 'bg-ball-six text-white border-transparent' };
  }
  return {
    text: String(ball.batterRuns),
    className: 'bg-surface-elevated text-ink-primary border-border-subtle',
  };
}

function describeBallFact(ball: BallEvent): string {
  const matchup = `${ball.bowler.name} to ${ball.batter.name}`;
  if (ball.isWicket) {
    return `${matchup} — WICKET (${ball.dismissalType.replace('_', ' ')})`;
  }
  if (ball.extraType === 'WIDE') {
    return `${matchup} — Wide (${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'})`;
  }
  if (ball.extraType === 'NO_BALL') {
    return `${matchup} — No-ball (${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'})`;
  }
  if (ball.extraType === 'BYE') {
    return `${matchup} — ${ball.extraRuns} bye${ball.extraRuns === 1 ? '' : 's'}`;
  }
  if (ball.extraType === 'LEG_BYE') {
    return `${matchup} — ${ball.extraRuns} leg-bye${ball.extraRuns === 1 ? '' : 's'}`;
  }
  if (ball.batterRuns === 0) return `${matchup} — no run`;
  if (ball.batterRuns === 4) return `${matchup} — FOUR`;
  if (ball.batterRuns === 6) return `${matchup} — SIX`;
  return `${matchup} — ${ball.batterRuns} run${ball.batterRuns === 1 ? '' : 's'}`;
}

export function BallFeed({ matchId, onDelivery, visible = true, edition, initialSince = 0 }: BallFeedProps) {
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [commentaryBySeq, setCommentaryBySeq] = useState<Record<number, string>>({});
  const [summaries, setSummaries] = useState<SummaryItem[]>([]);

  const initialBallsQuery = useQuery({
    queryKey: ['balls', matchId, edition],
    queryFn: () =>
      apiRequest<{ matchId: string; since: number; lastSeq: number; balls: BallEvent[] }>(
        `/api/matches/${encodeURIComponent(matchId)}/balls?since=0${edition === undefined ? '' : `&edition=${edition}`}`,
      ),
    enabled: edition !== undefined,
  });

  const summariesQuery = useQuery({
    queryKey: ['summaries', matchId],
    queryFn: () =>
      apiRequest<{ matchId: string; summaries: SummaryItem[] }>(
        `/api/matches/${encodeURIComponent(matchId)}/summaries`,
      ),
  });

  useEffect(() => {
    if (!initialBallsQuery.data?.balls) return;
    setBalls((prev) => {
      const map = new Map<number, BallEvent>();
      for (const b of prev) map.set(b.seq, b);
      for (const b of initialBallsQuery.data.balls) map.set(b.seq, b);
      return Array.from(map.values()).sort((a, b) => b.seq - a.seq);
    });
    setCommentaryBySeq((prev) => {
      const next = { ...prev };
      for (const b of initialBallsQuery.data.balls) {
        if (b.commentary) next[b.seq] = b.commentary;
      }
      return next;
    });
  }, [initialBallsQuery.data]);

  useEffect(() => {
    if (summariesQuery.data?.summaries) {
      setSummaries(summariesQuery.data.summaries);
    }
  }, [summariesQuery.data]);

  useMatchSocket({
    matchId: initialBallsQuery.data ? matchId : null,
    initialSince,
    onBall: useCallback((ball: BallEvent) => {
      setBalls((prev) => {
        if (prev.some((b) => b.seq === ball.seq)) return prev;
        return [ball, ...prev].slice(0, 60);
      });
      if (ball.commentary) {
        setCommentaryBySeq((prev) => ({ ...prev, [ball.seq]: ball.commentary! }));
      }
      onDelivery?.(ball);
    }, [onDelivery]),
    onCommentary: useCallback((event: CommentaryEvent) => {
      setCommentaryBySeq((prev) => ({ ...prev, [event.seq]: event.content }));
    }, []),
    onInningsSummary: useCallback((event: InningsSummaryEvent) => {
      setSummaries((prev) => {
        if (prev.some((s) => s.inningsId === event.inningsId)) return prev;
        return [
          {
            id: `live-${event.inningsId}`,
            inningsId: event.inningsId,
            inningsNumber: event.inningsNumber,
            highlights: event.highlights,
          },
          ...prev,
        ];
      });
    }, []),
  });

  const latestSummary = summaries[0];
  const visibleBalls = edition === undefined ? balls : balls.filter((ball) => ball.edition === edition);

  return (
    <div className={visible ? 'space-y-4' : 'hidden'}>
      {latestSummary && latestSummary.highlights.length > 0 && (
        <Card className="border-brand/30 bg-brand-soft/40">
          <CardHeader className="py-3 border-brand/20">
            <CardTitle className="flex items-center gap-2 text-brand">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Innings {latestSummary.inningsNumber} Highlights (AI Summary)
            </CardTitle>
            <Badge variant="neutral">Grounded</Badge>
          </CardHeader>
          <CardContent className="py-3 space-y-1.5">
            {latestSummary.highlights.map((item, idx) => (
              <p key={idx} className="text-sm text-ink-primary leading-snug">
                <span className="font-mono text-xs text-brand mr-2">0{idx + 1}.</span>
                {item}
              </p>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-brand" aria-hidden="true" />
            Ball-by-Ball Feed
          </CardTitle>
          <Badge variant="live">{visibleBalls.length} Loaded</Badge>
        </CardHeader>
        <CardContent className="p-0">
          {initialBallsQuery.isLoading && balls.length === 0 ? (
            <div className="p-5 space-y-3">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : initialBallsQuery.isError && balls.length === 0 ? (
            <div className="p-5">
              <ErrorState
                message="Unable to load deliveries right now."
                onRetry={() => void initialBallsQuery.refetch()}
              />
            </div>
          ) : visibleBalls.length === 0 ? (
            <div className="p-5">
              <EmptyState
                icon={<Radio className="h-5 w-5" />}
                title="Waiting for the next delivery"
                description="Live ball events and asynchronous AI commentary will stream here as soon as deliveries are recorded."
              />
            </div>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {visibleBalls.slice(0, 30).map((ball) => {
                const outcome = getBallOutcomeLabel(ball);
                const aiLine = commentaryBySeq[ball.seq];
                return (
                  <li key={ball.seq} className="px-5 py-3.5 space-y-2">
                    <div className="flex items-start gap-3">
                      <div className="flex flex-col items-center shrink-0 w-12">
                        <span className="font-mono text-xs font-semibold tabular-nums text-ink-secondary">
                          {ball.overDisplay}
                        </span>
                        <span
                          className={cn(
                            'mt-1 inline-flex h-7 min-w-[2rem] items-center justify-center rounded-sm border px-1.5 font-mono text-xs font-bold tabular-nums',
                            outcome.className,
                          )}
                        >
                          {outcome.text}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="text-sm font-medium text-ink-primary">
                            {describeBallFact(ball)}
                          </p>
                          <span className="shrink-0 font-mono text-xs tabular-nums text-ink-tertiary">
                            {ball.score.runs}/{ball.score.wickets}
                          </span>
                        </div>
                        {aiLine && (
                          <div className="mt-1.5 flex items-start gap-1.5 rounded-sm border border-border-subtle bg-surface-muted/70 px-2.5 py-1.5 text-xs text-ink-secondary">
                            <Sparkles className="h-3.5 w-3.5 text-brand shrink-0 mt-0.5" aria-hidden="true" />
                            <span>
                              <span className="font-semibold uppercase tracking-wider text-[10px] text-ink-tertiary mr-1.5">
                                AI Commentary
                              </span>
                              {aiLine}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
