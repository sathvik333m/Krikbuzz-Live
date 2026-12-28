import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import type { ChatMessageWsPayload } from '../lib/wsClient';
import { useAuthStore } from '../stores/authStore';
import { useMatchSocket } from '../hooks/useMatchSocket';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, EmptyState, Skeleton } from './ui';
import { cn } from '../lib/cn';

interface ChatPanelProps {
  matchId: string;
  initialSince?: number;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function ChatPanel({ matchId, initialSince = 0 }: ChatPanelProps) {
  const token = useAuthStore((s) => s.token);
  const currentUser = useAuthStore((s) => s.user);

  const [messages, setMessages] = useState<ChatMessageWsPayload[]>([]);
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'warn'; message: string } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const appendUnique = useCallback((incoming: ChatMessageWsPayload[]) => {
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      let changed = false;
      const next = [...prev];
      for (const msg of incoming) {
        if (!seen.has(msg.id)) {
          seen.add(msg.id);
          next.push(msg);
          changed = true;
        }
      }
      if (!changed) {
        return prev;
      }
      next.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      return next;
    });
  }, []);

  const historyQuery = useQuery({
    queryKey: ['chat', matchId],
    queryFn: () =>
      apiRequest<{ matchId: string; messages: ChatMessageWsPayload[] }>(
        `/api/matches/${encodeURIComponent(matchId)}/chat?limit=50`,
      ),
  });

  useEffect(() => {
    if (historyQuery.data?.messages) {
      appendUnique(historyQuery.data.messages);
    }
  }, [historyQuery.data, appendUnique]);

  useMatchSocket({
    matchId,
    initialSince,
    onChatMessage: useCallback(
      (msg: ChatMessageWsPayload) => {
        appendUnique([msg]);
      },
      [appendUnique],
    ),
  });

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const sendMutation = useMutation({
    mutationFn: (messageText: string) =>
      apiRequest<{ message: ChatMessageWsPayload }>(
        `/api/matches/${encodeURIComponent(matchId)}/chat`,
        {
          method: 'POST',
          token,
          body: { text: messageText },
        },
      ),
    onSuccess: (data) => {
      setText('');
      setFeedback(null);
      appendUnique([data.message]);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setFeedback({
            kind: 'warn',
            message: err.message || 'Slow down — max 5 messages every 10 seconds.',
          });
          return;
        }
        if (err.status === 422) {
          setFeedback({
            kind: 'error',
            message: `Message blocked: ${err.message}`,
          });
          return;
        }
        if (err.status === 503) {
          setFeedback({
            kind: 'warn',
            message: err.message || 'Moderation is temporarily unavailable. Please try again shortly.',
          });
          return;
        }
        setFeedback({ kind: 'error', message: err.message });
        return;
      }
      setFeedback({ kind: 'error', message: 'Unable to send message right now.' });
    },
  });

  const handleSubmit = (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sendMutation.isPending || !token) {
      return;
    }
    sendMutation.mutate(trimmed);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSubmit();
    }
  };

  return (
    <Card className="flex flex-col h-[460px]">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-brand" aria-hidden="true" />
          Fan Chat
        </CardTitle>
        <Badge variant="neutral">Moderated</Badge>
      </CardHeader>

      <CardContent className="flex-1 overflow-y-auto space-y-2.5 p-4">
        {historyQuery.isLoading && messages.length === 0 ? (
          <div className="space-y-2.5">
            <Skeleton className="h-12 w-3/4" />
            <Skeleton className="h-12 w-2/3 ml-auto" />
            <Skeleton className="h-12 w-4/5" />
          </div>
        ) : messages.length === 0 ? (
          <EmptyState
            icon={<MessageSquare className="h-4 w-4" />}
            title="Start the match conversation"
            description="Share reactions to every over. All messages are checked by moderation before posting."
            className="py-8"
          />
        ) : (
          messages.map((msg) => {
            const isOwn = currentUser?.id === msg.userId;
            return (
              <div
                key={msg.id}
                className={cn(
                  'max-w-[85%] rounded-md border px-3 py-2 text-sm',
                  isOwn
                    ? 'ml-auto border-brand/30 bg-brand-soft text-ink-primary'
                    : 'border-border-subtle bg-surface-muted text-ink-primary',
                )}
              >
                <div className="flex items-baseline justify-between gap-3 mb-0.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                    {isOwn ? 'You' : msg.userName}
                  </span>
                  <span className="text-[10px] tabular-nums text-ink-tertiary">
                    {formatTime(msg.createdAt)}
                  </span>
                </div>
                <p className="leading-snug break-words">{msg.text}</p>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </CardContent>

      <div className="border-t border-border-subtle p-3 space-y-2">
        {feedback && (
          <div
            role="alert"
            className={cn(
              'flex items-start gap-2 rounded-sm border px-2.5 py-1.5 text-xs',
              feedback.kind === 'warn'
                ? 'border-status-warn/30 bg-status-warn/10 text-status-warn'
                : 'border-status-error/30 bg-status-error/10 text-status-error',
            )}
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{feedback.message}</span>
          </div>
        )}

        {token ? (
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={handleKeyDown}
              maxLength={500}
              placeholder="React to the match…"
              aria-label="Chat message"
              className="h-10 flex-1 rounded-md border border-border-subtle bg-surface px-3 text-sm text-ink-primary placeholder:text-ink-tertiary focus:border-brand"
            />
            <Button
              type="submit"
              size="md"
              isLoading={sendMutation.isPending}
              disabled={!text.trim()}
              aria-label="Send message"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </Button>
          </form>
        ) : (
          <p className="text-center text-xs text-ink-secondary py-1">
            Sign in to join the live match chat.
          </p>
        )}
      </div>
    </Card>
  );
}
