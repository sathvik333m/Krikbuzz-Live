import { Sparkles } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, EmptyState, Badge } from '../components/ui';

export function AskMatchPage() {
  return (
    <div className="space-y-6">
      <div className="border-b border-border-subtle pb-4">
        <div className="flex items-center gap-2 mb-1">
          <Badge variant="neutral">Intelligence</Badge>
          <span className="text-xs font-medium uppercase tracking-wider text-ink-tertiary">
            Grounded Match Q&amp;A
          </span>
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold uppercase tracking-tight text-ink-primary">
          Ask the Match
        </h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Match Intelligence Console</CardTitle>
          <span className="text-xs text-ink-tertiary">Awaiting Phase 5</span>
        </CardHeader>
        <CardContent>
          <EmptyState
            icon={<Sparkles className="h-5 w-5" />}
            title="Ask the Match is not connected yet"
            description="Grounded question answering powered by Gemini and authoritative PostgreSQL match facts will be enabled here in Phase 5."
          />
        </CardContent>
      </Card>
    </div>
  );
}
