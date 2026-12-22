import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight, MapPin, Radio, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { BallFeed } from '../components/BallFeed';
import { ChatPanel } from '../components/ChatPanel';
import { PredictionPanel } from '../components/PredictionPanel';
import type { BallEvent } from '../lib/wsClient';
import { Badge, Card, CardContent, CardHeader, CardTitle, ErrorState, Skeleton } from '../components/ui';

interface ScorecardInnings {
  inningsNumber: number;
  battingTeam: { code: string; name: string };
  bowlingTeam: { code: string; name: string };
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  crr: number;
  rrr: number | null;
  currentStriker: { name: string } | null;
  currentNonStriker: { name: string } | null;
  currentBowler: { name: string } | null;
  battingScorecard: Array<{ name: string; runs: number; ballsFaced: number; fours: number; sixes: number; strikeRate: number; isOut: boolean; dismissalText: string | null }>;
  bowlingScorecard: Array<{ name: string; overs: string; maidens: number; runsConceded: number; wickets: number; economy: number }>;
}
interface MatchDetail {
  id: string; title: string; format: string; status: string; venue: string; edition: number;
  currentInningsNumber: 1 | 2; targetRuns: number | null; resultSummary: string | null;
  teamA: { code: string; name: string; shortName: string; primaryColor: string };
  teamB: { code: string; name: string; shortName: string; primaryColor: string };
  innings: ScorecardInnings[];
}

function TeamMark({ code, color }: { code: string; color: string }) {
  return <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border-subtle text-sm font-extrabold text-white" style={{ backgroundColor: color }}>{code.slice(0, 3)}</span>;
}

export function MatchCentrePage() {
  const queryClient = useQueryClient();
  const matchQuery = useQuery({ queryKey: ['match', 'demo'], queryFn: () => apiRequest<MatchDetail>('/api/matches/demo'), refetchInterval: 3000 });
  const onDelivery = useCallback((ball: BallEvent) => {
    queryClient.setQueryData<MatchDetail>(['match', 'demo'], (current) => {
      if (!current) return current;
      return {
        ...current,
        innings: current.innings.map((innings) => innings.inningsNumber !== ball.inningsNumber ? innings : {
          ...innings,
          runs: ball.score.runs,
          wickets: ball.score.wickets,
          legalBalls: ball.score.legalBalls,
          overs: ball.score.overs,
          crr: ball.score.crr,
          rrr: ball.score.rrr,
        }),
      };
    });
  }, [queryClient]);
  if (matchQuery.isLoading) return <div className="space-y-4"><Skeleton className="h-48 w-full"/><Skeleton className="h-80 w-full"/></div>;
  if (matchQuery.isError || !matchQuery.data) return <ErrorState message="The demo match could not be loaded." onRetry={() => void matchQuery.refetch()} />;

  const match = matchQuery.data;
  const current = match.innings.find((i) => i.inningsNumber === match.currentInningsNumber) ?? match.innings[0];
  return <div className="space-y-5">
    <section className="overflow-hidden border border-border-subtle bg-surface shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2"><Badge variant={match.status === 'LIVE' ? 'live' : 'neutral'}><Radio className="mr-1 h-3 w-3"/>{match.status.replace('_', ' ')}</Badge><span className="text-xs font-semibold uppercase tracking-widest text-ink-tertiary">{match.format} · Edition {match.edition}</span></div>
        <div className="flex items-center gap-1.5 text-xs text-ink-secondary"><MapPin className="h-3.5 w-3.5"/>{match.venue}</div>
      </div>
      <div className="grid gap-5 px-4 py-6 sm:grid-cols-[1fr_auto_1fr] sm:items-center sm:px-8 sm:py-8">
        <div className="flex items-center gap-3"><TeamMark code={match.teamA.code} color={match.teamA.primaryColor}/><div><p className="text-xs font-bold uppercase tracking-widest text-ink-tertiary">{match.teamA.shortName}</p><h2 className="font-display text-lg font-bold leading-tight sm:text-xl">{match.teamA.name}</h2></div></div>
        <div className="text-center"><p className="text-[10px] font-bold uppercase tracking-[.22em] text-ink-tertiary">{current ? `${current.battingTeam.code} batting · innings ${current.inningsNumber}` : 'Match not started'}</p>{current ? <div className="mt-1 flex items-baseline justify-center gap-2"><span className="score-display text-6xl font-extrabold tracking-tight sm:text-7xl">{current.runs}/{current.wickets}</span><span className="font-mono text-sm text-ink-secondary">{current.overs} ov</span></div> : <div className="score-display mt-2 text-5xl font-bold">—</div>}{match.resultSummary && <p className="mt-2 text-sm font-semibold text-brand">{match.resultSummary}</p>}</div>
        <div className="flex items-center justify-end gap-3"><div className="text-right"><p className="text-xs font-bold uppercase tracking-widest text-ink-tertiary">{match.teamB.shortName}</p><h2 className="font-display text-lg font-bold leading-tight sm:text-xl">{match.teamB.name}</h2></div><TeamMark code={match.teamB.code} color={match.teamB.primaryColor}/></div>
      </div>
      {current && <div className="grid grid-cols-2 border-t border-border-subtle sm:grid-cols-4">
        <Stat label="Current run rate" value={current.crr.toFixed(2)}/><Stat label="Target" value={match.targetRuns ? String(match.targetRuns) : '—'}/><Stat label="Required rate" value={current.rrr !== null ? current.rrr.toFixed(2) : '—'}/><Stat label="Sequence" value={`#${match.edition}.${match.innings.length}`} />
      </div>}
    </section>

    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,.85fr)]">
      <div className="min-w-0 space-y-5">
        {current && <Card><CardHeader><CardTitle>At the crease</CardTitle><span className="text-xs text-ink-tertiary">Live player figures</span></CardHeader><CardContent className="grid gap-3 sm:grid-cols-3">
          <Player label="Striker" name={current.currentStriker?.name ?? '—'} detail="Currently batting"/><Player label="Non-striker" name={current.currentNonStriker?.name ?? '—'} detail="At the other end"/><Player label="Bowler" name={current.currentBowler?.name ?? '—'} detail="Current spell"/>
        </CardContent></Card>}
        {current && <Card><CardHeader><CardTitle>{current.battingTeam.name} innings</CardTitle><span className="text-xs tabular-nums text-ink-secondary">{current.runs}/{current.wickets} · {current.overs} ov · RR {current.crr.toFixed(2)}</span></CardHeader><CardContent className="p-0"><div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-sm"><thead className="bg-surface-muted text-[10px] font-bold uppercase tracking-wider text-ink-tertiary"><tr><th className="px-4 py-2.5">Batter</th><th className="px-2 py-2.5">Dismissal</th><th className="px-2 py-2.5 text-right">R</th><th className="px-2 py-2.5 text-right">B</th><th className="px-2 py-2.5 text-right">4s</th><th className="px-4 py-2.5 text-right">SR</th></tr></thead><tbody className="divide-y divide-border-subtle">{current.battingScorecard.map((b) => <tr key={b.name}><td className="px-4 py-3 font-semibold">{b.name}{!b.isOut && <span className="ml-1 text-brand">*</span>}</td><td className="max-w-40 truncate px-2 py-3 text-xs text-ink-secondary">{b.isOut ? b.dismissalText || 'out' : 'not out'}</td><td className="px-2 py-3 text-right font-bold tabular-nums">{b.runs}</td><td className="px-2 py-3 text-right tabular-nums text-ink-secondary">{b.ballsFaced}</td><td className="px-2 py-3 text-right tabular-nums text-ink-secondary">{b.fours}</td><td className="px-4 py-3 text-right tabular-nums text-ink-secondary">{b.strikeRate.toFixed(1)}</td></tr>)}</tbody></table></div></CardContent></Card>}
        {current && <Card><CardHeader><CardTitle>{current.bowlingTeam.name} bowling</CardTitle></CardHeader><CardContent className="p-0"><div className="overflow-x-auto"><table className="w-full min-w-[440px] text-left text-sm"><thead className="bg-surface-muted text-[10px] font-bold uppercase tracking-wider text-ink-tertiary"><tr><th className="px-4 py-2.5">Bowler</th><th className="px-2 py-2.5 text-right">O</th><th className="px-2 py-2.5 text-right">M</th><th className="px-2 py-2.5 text-right">R</th><th className="px-2 py-2.5 text-right">W</th><th className="px-4 py-2.5 text-right">Econ</th></tr></thead><tbody className="divide-y divide-border-subtle">{current.bowlingScorecard.map((b) => <tr key={b.name}><td className="px-4 py-3 font-semibold">{b.name}</td><td className="px-2 py-3 text-right tabular-nums">{b.overs}</td><td className="px-2 py-3 text-right tabular-nums">{b.maidens}</td><td className="px-2 py-3 text-right tabular-nums">{b.runsConceded}</td><td className="px-2 py-3 text-right font-bold tabular-nums">{b.wickets}</td><td className="px-4 py-3 text-right tabular-nums">{b.economy.toFixed(2)}</td></tr>)}</tbody></table></div></CardContent></Card>}
        <BallFeed matchId="demo" onDelivery={onDelivery}/>
      </div>
      <aside className="min-w-0 space-y-5">
        {current && <PredictionPanel matchId="demo" currentInningsNumber={current.inningsNumber as 1|2} legalBalls={current.legalBalls} matchStatus={match.status}/>}
        <ChatPanel matchId="demo"/>
        <Card><CardContent className="flex items-start gap-2.5 p-4 text-xs leading-relaxed text-ink-secondary"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-brand"/>Scores and player figures come from recorded match deliveries. AI commentary is presented separately from official scoring.</CardContent></Card>
        <Link to="/leaderboard" className="flex items-center justify-between border border-border-subtle bg-surface px-4 py-3 text-sm font-semibold hover:border-brand/50"><span>View prediction standings</span><ArrowUpRight className="h-4 w-4 text-brand"/></Link>
      </aside>
    </div>
  </div>;
}

function Stat({ label, value }: { label: string; value: string }) { return <div className="border-t border-border-subtle px-4 py-3 sm:border-r sm:border-t-0 sm:px-5"><p className="text-[10px] font-bold uppercase tracking-wider text-ink-tertiary">{label}</p><p className="mt-1 font-mono text-lg font-semibold tabular-nums">{value}</p></div>; }
function Player({ label, name, detail }: { label: string; name: string; detail: string }) { return <div className="border-l-2 border-brand pl-3"><p className="text-[10px] font-bold uppercase tracking-widest text-ink-tertiary">{label}</p><p className="mt-1 font-semibold">{name}</p><p className="text-xs text-ink-secondary">{detail}</p></div>; }
