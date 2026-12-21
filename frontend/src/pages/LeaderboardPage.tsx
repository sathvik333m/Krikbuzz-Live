import { LeaderboardTable } from '../components/LeaderboardTable';
import { Badge } from '../components/ui';

export function LeaderboardPage() {
  return (
    <div className="space-y-6">
      <div className="border-b border-border-subtle pb-4">
        <div className="flex items-center gap-2 mb-1">
          <Badge variant="live">Live Standings</Badge>
          <span className="text-xs font-medium uppercase tracking-wider text-ink-tertiary">
            Demo Match Predictions
          </span>
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold uppercase tracking-tight text-ink-primary">
          Leaderboard
        </h1>
      </div>

      <LeaderboardTable matchId="demo" />
    </div>
  );
}
