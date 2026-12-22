import { useQuery } from '@tanstack/react-query';
import { Trophy } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, ErrorState, Skeleton } from './ui';

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  correctCount: number;
  totalPredictions: number;
  currentStreak: number;
}

interface LeaderboardResponse {
  matchId: string;
  edition: number;
  leaderboard: LeaderboardEntry[];
}

interface LeaderboardTableProps {
  matchId: string;
}

export function LeaderboardTable({ matchId }: LeaderboardTableProps) {
  const currentUserId = useAuthStore((state) => state.user?.id);
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['leaderboard', matchId],
    queryFn: () =>
      apiRequest<LeaderboardResponse>(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`),
    refetchInterval: 5000,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Match Standings</CardTitle>
        {data && <Badge variant="neutral">Edition {data.edition}</Badge>}
      </CardHeader>
      <CardContent className="p-0">
        {isLoading ? (
          <div className="p-5 space-y-3">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : isError ? (
          <div className="p-5">
            <ErrorState
              message={error instanceof Error ? error.message : 'Unable to load leaderboard.'}
              onRetry={() => void refetch()}
            />
          </div>
        ) : !data || data.leaderboard.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={<Trophy className="h-5 w-5" />}
              title="No scored predictions yet"
              description="Submit an over prediction before the over begins. Standings update automatically after each completed over."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border-subtle bg-surface-muted/60 text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">
                  <th className="py-3 pl-5 pr-3 w-14">Rank</th>
                  <th className="py-3 px-3">Fan</th>
                  <th className="py-3 px-3 text-right">Correct</th>
                  <th className="py-3 px-3 text-right">Picks</th>
                  <th className="py-3 pl-3 pr-5 text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {data.leaderboard.map((entry) => (
                  <tr key={entry.userId} aria-current={entry.userId === currentUserId ? 'true' : undefined} className={`transition-colors hover:bg-surface-elevated/50 ${entry.userId === currentUserId ? 'bg-brand-soft/50' : ''}`}>
                    <td className="py-3 pl-5 pr-3 font-mono text-xs font-semibold tabular-nums text-ink-secondary">
                      #{entry.rank}
                    </td>
                    <td className="py-3 px-3 font-medium text-ink-primary">{entry.name}{entry.userId === currentUserId && <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-brand">You</span>}</td>
                    <td className="py-3 px-3 text-right tabular-nums text-ink-secondary">
                      {entry.correctCount}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-ink-tertiary">
                      {entry.totalPredictions}
                    </td>
                    <td className="py-3 pl-3 pr-5 text-right font-display text-lg font-bold tabular-nums text-brand">
                      {entry.totalPoints}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
