import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, CheckCircle2, Clock } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from './ui';
import { cn } from '../lib/cn';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionRecord {
  id: string;
  matchId: string;
  edition: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  status: 'PENDING' | 'LOCKED' | 'SETTLED' | 'VOID';
  actualRuns: number | null;
  pointsAwarded: number;
  createdAt: string;
  settledAt: string | null;
}

interface PredictionPanelProps {
  matchId: string;
  currentInningsNumber: 1 | 2;
  legalBalls: number;
  matchStatus: string;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5', hint: 'Quiet over' },
  { value: '6-10', label: '6–10', hint: 'Balanced' },
  { value: '11+', label: '11+', hint: 'Big over' },
];

export function PredictionPanel({
  matchId,
  currentInningsNumber,
  legalBalls,
  matchStatus,
}: PredictionPanelProps) {
  const token = useAuthStore((s) => s.token);
  const pushToast = useToastStore((s) => s.push);
  const queryClient = useQueryClient();

  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>('6-10');

  // Target the next unstarted over strictly from server-synced legalBalls.
  // Authoritative locking is ALWAYS enforced on the backend.
  const currentCompletedOvers = Math.floor(legalBalls / 6);
  const targetOver = legalBalls % 6 === 0 && legalBalls === 0 ? 0 : currentCompletedOvers + 1;
  const isLockedState = matchStatus !== 'LIVE' || targetOver >= 20;

  const myPredictionsQuery = useQuery({
    queryKey: ['predictions', 'me', matchId],
    queryFn: () =>
      apiRequest<{ matchId: string; edition: number; predictions: PredictionRecord[] }>(
        `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
        { token },
      ),
    enabled: Boolean(token),
    refetchInterval: 5000,
  });

  const existingForTarget = myPredictionsQuery.data?.predictions.find(
    (p) => p.innings === currentInningsNumber && p.over === targetOver,
  );

  const submitMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ prediction: PredictionRecord }>(
        `/api/matches/${encodeURIComponent(matchId)}/predictions`,
        {
          method: 'POST',
          token,
          body: {
            innings: currentInningsNumber,
            over: targetOver,
            bucket: selectedBucket,
          },
        },
      ),
    onSuccess: (data) => {
      pushToast({
        variant: 'success',
        title: `Prediction locked: ${data.prediction.bucket}`,
        description: `Innings ${data.prediction.innings}, Over ${data.prediction.over + 1}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['predictions', 'me', matchId] });
      void queryClient.invalidateQueries({ queryKey: ['leaderboard', matchId] });
    },
    onError: (err) => {
      const message =
        err instanceof ApiError ? err.message : 'Unable to submit prediction right now.';
      pushToast({
        variant: 'error',
        title: err instanceof ApiError && err.code === 'PREDICTION_LOCKED' ? 'Over Locked' : 'Prediction Failed',
        description: message,
      });
      void queryClient.invalidateQueries({ queryKey: ['predictions', 'me', matchId] });
    },
  });

  const recentSettled = (myPredictionsQuery.data?.predictions ?? []).filter(
    (p) => p.status === 'SETTLED',
  ).slice(0, 3);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Over Prediction</CardTitle>
        <Badge variant={isLockedState ? 'warn' : 'live'}>
          {isLockedState ? (
            <>
              <Lock className="h-3 w-3" aria-hidden="true" /> Locked
            </>
          ) : (
            <>
              <Clock className="h-3 w-3" aria-hidden="true" /> Over {targetOver + 1} Open
            </>
          )}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-ink-secondary leading-relaxed">
          Predict total runs in <span className="font-semibold text-ink-primary">Innings {currentInningsNumber}, Over {targetOver + 1}</span>. Exact match: <span className="font-semibold text-ink-primary">10 pts</span>. Adjacent bucket: <span className="font-semibold text-ink-primary">3 pts</span>. Server locks picks once the first ball is bowled.
        </p>

        {existingForTarget ? (
          <div className="flex items-center justify-between rounded-md border border-brand/30 bg-brand-soft px-4 py-3">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-brand shrink-0" aria-hidden="true" />
              <div className="text-sm">
                <span className="font-semibold text-ink-primary">
                  Pick submitted: {existingForTarget.bucket} runs
                </span>
                <p className="text-xs text-ink-secondary">
                  Waiting for Over {existingForTarget.over + 1} to complete
                </p>
              </div>
            </div>
            <Badge variant="neutral">{existingForTarget.status}</Badge>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Run bucket selection">
              {BUCKETS.map((b) => {
                const active = selectedBucket === b.value;
                return (
                  <button
                    key={b.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={isLockedState || submitMutation.isPending}
                    onClick={() => setSelectedBucket(b.value)}
                    className={cn(
                      'flex flex-col items-center justify-center rounded-md border px-3 py-3 transition-colors disabled:opacity-50',
                      active
                        ? 'border-brand bg-brand-soft text-ink-primary'
                        : 'border-border-subtle bg-surface-muted text-ink-secondary hover:border-border-strong hover:text-ink-primary',
                    )}
                  >
                    <span className="font-display text-xl font-bold tabular-nums">{b.label}</span>
                    <span className="text-[10px] uppercase tracking-wider mt-0.5">{b.hint}</span>
                  </button>
                );
              })}
            </div>

            {token ? (
              <Button
                className="w-full"
                isLoading={submitMutation.isPending}
                disabled={isLockedState}
                onClick={() => submitMutation.mutate()}
              >
                {isLockedState ? 'Over Locked' : `Lock In ${selectedBucket} Runs`}
              </Button>
            ) : (
              <p className="rounded-md border border-border-subtle bg-surface-muted px-3 py-2 text-center text-xs text-ink-secondary">
                Sign in to submit over predictions and climb the leaderboard.
              </p>
            )}
          </>
        )}

        {recentSettled.length > 0 && (
          <div className="border-t border-border-subtle pt-3 space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">
              Recent Results
            </h3>
            <div className="space-y-1.5">
              {recentSettled.map((pred) => (
                <div
                  key={pred.id}
                  className="flex items-center justify-between rounded-sm bg-surface-muted px-3 py-1.5 text-xs tabular-nums"
                >
                  <span className="text-ink-secondary">
                    Inn {pred.innings} · Ov {pred.over + 1} · Pick{' '}
                    <span className="font-semibold text-ink-primary">{pred.bucket}</span> (Actual:{' '}
                    {pred.actualRuns ?? 0})
                  </span>
                  <Badge variant={pred.pointsAwarded === 10 ? 'live' : pred.pointsAwarded === 3 ? 'warn' : 'neutral'}>
                    +{pred.pointsAwarded}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
