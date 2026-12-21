import { Radio } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, EmptyState, Badge } from '../components/ui';

export function MatchCentrePage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border-subtle pb-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Badge variant="neutral">Match Centre</Badge>
            <span className="text-xs font-medium uppercase tracking-wider text-ink-tertiary">
              T20 Broadcast Feed
            </span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold uppercase tracking-tight text-ink-primary">
            Live Scoreboard
          </h1>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Active Match Stream</CardTitle>
          <span className="text-xs text-ink-tertiary">Awaiting Phase 2–3 backend feed</span>
        </CardHeader>
        <CardContent>
          <EmptyState
            icon={<Radio className="h-5 w-5" />}
            title="No live match feed connected yet"
            description="The editorial shell and design system are initialized. Live ball-by-ball scoring, WebSocket replay, commentary, predictions, and chat will connect here in upcoming phases."
          />
        </CardContent>
      </Card>
    </div>
  );
}
