import { BallFeed } from '../components/BallFeed';
import { Badge } from '../components/ui';

export function MatchCentrePage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border-subtle pb-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Badge variant="live">Live Match</Badge>
            <span className="text-xs font-medium uppercase tracking-wider text-ink-tertiary">
              Demo T20 Broadcast Feed
            </span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold uppercase tracking-tight text-ink-primary">
            Match Centre
          </h1>
        </div>
      </div>

      <BallFeed matchId="demo" />
    </div>
  );
}
