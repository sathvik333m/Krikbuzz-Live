import { Trophy } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, EmptyState, Badge } from '../components/ui';

export function LeaderboardPage() {
  return (
    <div className="space-y-6">
      <div className="border-b border-border-subtle pb-4">
        <div className="flex items-center gap-2 mb-1">
          <Badge variant="neutral">Predictions</Badge>
          <span className="text-xs font-medium uppercase tracking-wider text-ink-tertiary">
            Match Standings
          </span>
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold uppercase tracking-tight text-ink-primary">
          Leaderboard
        </h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Over Prediction Rankings</CardTitle>
          <span className="text-xs text-ink-tertiary">Awaiting Phase 4</span>
        </CardHeader>
        <CardContent>
          <EmptyState
            icon={<Trophy className="h-5 w-5" />}
            title="Standings are not available yet"
            description="Once prediction locking and transactional over settlement are implemented, ranked player standings will appear here."
          />
        </CardContent>
      </Card>
    </div>
  );
}
