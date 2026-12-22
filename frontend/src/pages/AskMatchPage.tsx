import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertCircle, RefreshCw, Send, Sparkles, ShieldAlert } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '../components/ui';
import { cn } from '../lib/cn';

const MATCH_ID = 'demo';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'Who is bowling?',
  'How many runs have been scored?',
  'What is the current run rate?',
  'How many wickets have fallen?',
  'What is the target?',
  'How many runs are required?',
];

interface QaEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  kind?: 'normal' | 'refusal' | 'error';
  retryQuestion?: string;
}

interface MatchSummaryResponse {
  matches: Array<{
    id: string;
    title: string;
    status: string;
    currentInnings: {
      battingTeamCode: string;
      runs: number;
      wickets: number;
      overs: string;
      crr: number;
    } | null;
  }>;
}

function isRefusalText(answer: string): boolean {
  return (
    answer.includes('I can only answer questions using the verified live data') ||
    answer.includes('I cannot ignore match data boundaries')
  );
}

export function AskMatchPage() {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<QaEntry[]>([]);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  const matchesQuery = useQuery({
    queryKey: ['matches'],
    queryFn: () => apiRequest<MatchSummaryResponse>('/api/matches'),
    refetchInterval: 5000,
  });

  const demoMatch = matchesQuery.data?.matches.find((m) => m.id === MATCH_ID);

  const scrollToBottom = () => {
    window.setTimeout(() => {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 30);
  };

  const askMutation = useMutation({
    mutationFn: (q: string) =>
      apiRequest<{ answer: string }>(`/api/matches/${MATCH_ID}/ask`, {
        method: 'POST',
        body: { question: q },
      }),
    onSuccess: (data) => {
      const refusal = isRefusalText(data.answer);
      setHistory((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.answer,
          kind: refusal ? 'refusal' : 'normal',
        },
      ]);
      scrollToBottom();
    },
    onError: (err, failedQuestion) => {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Unable to reach Match Intelligence. Please try again.';
      setHistory((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: msg,
          kind: 'error',
          retryQuestion: failedQuestion,
        },
      ]);
      scrollToBottom();
    },
  });

  const submitQuestion = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.length < 2 || askMutation.isPending) return;
    setQuestion('');
    setHistory((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', text: trimmed },
    ]);
    scrollToBottom();
    askMutation.mutate(trimmed);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitQuestion(question);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border-subtle pb-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Badge variant="live">Grounded AI</Badge>
            <span className="text-xs font-medium uppercase tracking-wider text-ink-tertiary">
              Authoritative Match Facts
            </span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold uppercase tracking-tight text-ink-primary">
            Ask the Match
          </h1>
        </div>

        {demoMatch?.currentInnings && (
          <div className="flex items-center gap-3 rounded-md border border-border-subtle bg-surface px-4 py-2 text-xs">
            <span className="font-semibold uppercase tracking-wider text-ink-secondary">
              {demoMatch.currentInnings.battingTeamCode}
            </span>
            <span className="font-display text-xl font-bold tabular-nums text-ink-primary leading-none">
              {demoMatch.currentInnings.runs}/{demoMatch.currentInnings.wickets}
            </span>
            <span className="font-mono tabular-nums text-ink-tertiary">
              ({demoMatch.currentInnings.overs} ov · CRR {demoMatch.currentInnings.crr.toFixed(2)})
            </span>
          </div>
        )}
      </div>

      <Card className="flex flex-col min-h-[500px]">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-brand" aria-hidden="true" />
            Match Intelligence Console
          </CardTitle>
          <Badge variant="neutral">Verified SQL Facts</Badge>
        </CardHeader>

        <CardContent className="flex-1 flex flex-col gap-4 p-5">
          {/* Suggested questions */}
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">
              Suggested Questions
            </p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={askMutation.isPending}
                  onClick={() => submitQuestion(q)}
                  className="rounded-full border border-border-subtle bg-surface-muted px-3 py-1.5 text-xs font-medium text-ink-secondary hover:border-brand/50 hover:text-ink-primary hover:bg-brand-soft transition-colors disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {/* Conversation thread */}
          <div className="flex-1 overflow-y-auto space-y-3 border-t border-border-subtle pt-4">
            {history.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-md border border-border-subtle bg-surface-muted text-brand">
                  <Sparkles className="h-5 w-5" aria-hidden="true" />
                </div>
                <p className="text-sm font-semibold text-ink-primary">
                  Ask anything about the live match
                </p>
                <p className="mt-1 max-w-md text-xs text-ink-secondary leading-relaxed">
                  Answers are computed from verified PostgreSQL match records. Unsupported questions
                  outside the current match are politely refused.
                </p>
              </div>
            ) : (
              history.map((entry) => (
                <div
                  key={entry.id}
                  className={cn(
                    'max-w-[88%] rounded-md border px-4 py-3 text-sm leading-relaxed',
                    entry.role === 'user'
                      ? 'ml-auto border-brand/30 bg-brand-soft text-ink-primary'
                      : entry.kind === 'error'
                        ? 'border-status-error/30 bg-status-error/10 text-ink-primary'
                        : entry.kind === 'refusal'
                          ? 'border-status-warn/35 bg-status-warn/10 text-ink-primary'
                          : 'border-border-subtle bg-surface-muted text-ink-primary',
                  )}
                >
                  {entry.role === 'assistant' && entry.kind === 'refusal' && (
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-status-warn mb-1">
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      Outside Match Scope
                    </div>
                  )}
                  {entry.role === 'assistant' && entry.kind === 'error' && (
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-status-error mb-1">
                      <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      Request Error
                    </div>
                  )}
                  <p>{entry.text}</p>
                  {entry.retryQuestion && (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="mt-2.5"
                      onClick={() => submitQuestion(entry.retryQuestion!)}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Retry
                    </Button>
                  )}
                </div>
              ))
            )}

            {askMutation.isPending && (
              <div
                aria-live="polite"
                className="inline-flex items-center gap-2 rounded-md border border-border-subtle bg-surface-muted px-4 py-2.5 text-xs text-ink-secondary"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-brand animate-pulse" aria-hidden="true" />
                Checking verified match stats…
              </div>
            )}
            <div ref={listEndRef} />
          </div>

          {/* Input form */}
          <form onSubmit={handleSubmit} className="flex items-center gap-2 border-t border-border-subtle pt-4">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={300}
              placeholder="Ask about score, top scorer, bowler, run rate, or target…"
              aria-label="Ask a question about the match"
              className="h-11 flex-1 rounded-md border border-border-subtle bg-surface px-3.5 text-sm text-ink-primary placeholder:text-ink-tertiary focus:border-brand"
            />
            <Button
              type="submit"
              size="lg"
              isLoading={askMutation.isPending}
              disabled={question.trim().length < 2}
              aria-label="Submit question"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Ask</span>
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
