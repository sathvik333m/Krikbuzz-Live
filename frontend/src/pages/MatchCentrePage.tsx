import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight, ChartNoAxesColumnIncreasing, ChevronRight, MapPin, MessageCircle, Radio, ShieldCheck, Sparkles, Target, Trophy } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { BallFeed } from '../components/BallFeed';
import { ChatPanel } from '../components/ChatPanel';
import { PredictionPanel } from '../components/PredictionPanel';
import type { BallEvent } from '../lib/wsClient';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '../components/ui';
import { cn } from '../lib/cn';

interface BattingLine {
  playerId: string;
  name: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissalText: string | null;
}
interface BowlingLine {
  playerId: string;
  name: string;
  overs: string;
  maidens: number;
  runsConceded: number;
  wickets: number;
  economy: number;
}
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
  currentStriker: { id: string; name: string } | null;
  currentNonStriker: { id: string; name: string } | null;
  currentBowler: { id: string; name: string } | null;
  battingScorecard: BattingLine[];
  bowlingScorecard: BowlingLine[];
}
interface MatchDetail {
  id: string;
  title: string;
  format: string;
  status: string;
  venue: string;
  edition: number;
  lastSeq: number;
  currentInningsNumber: 1 | 2;
  targetRuns: number | null;
  resultSummary: string | null;
  teamA: { code: string; name: string; shortName: string; primaryColor: string };
  teamB: { code: string; name: string; shortName: string; primaryColor: string };
  innings: ScorecardInnings[];
}
interface BallHistory { matchId: string; since: number; lastSeq: number; balls: BallEvent[] }

function hasTeamCode(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && 'code' in value
    && typeof (value as { code?: unknown }).code === 'string');
}

function hasMatchCentreShape(value: MatchDetail): boolean {
  return hasTeamCode(value.teamA) && hasTeamCode(value.teamB) && Array.isArray(value.innings)
    && value.innings.every((innings) => hasTeamCode(innings.battingTeam) && hasTeamCode(innings.bowlingTeam));
}

type CentreTab = 'overview' | 'scorecard' | 'commentary';
type EngagementTab = 'predict' | 'chat';
const centreTabs: Array<{ id: CentreTab; label: string }> = [
  { id: 'overview', label: 'Match overview' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'commentary', label: 'Commentary' },
];

function TeamMark({ code, color, large = false }: { code: string; color: string; large?: boolean }) {
  return <span className={cn('grid shrink-0 place-items-center rounded-full border border-white/15 font-display font-bold text-white shadow-card', large ? 'h-14 w-14 text-base sm:h-[4.5rem] sm:w-[4.5rem] sm:text-xl' : 'h-9 w-9 text-xs')} style={{ backgroundColor: color }}>{code.slice(0, 3)}</span>;
}

function formatBall(ball: BallEvent): { value: string; style: string } {
  if (ball.isWicket) return { value: 'W', style: 'bg-ball-wicket text-white' };
  if (ball.extraType === 'WIDE') return { value: `${ball.extraRuns}wd`, style: 'border border-ball-extra/50 text-ball-extra bg-ball-extra/10' };
  if (ball.extraType === 'NO_BALL') return { value: `${ball.totalRuns}nb`, style: 'border border-ball-extra/50 text-ball-extra bg-ball-extra/10' };
  if (ball.extraType === 'BYE') return { value: `${ball.extraRuns}b`, style: 'border border-ball-extra/50 text-ball-extra bg-ball-extra/10' };
  if (ball.extraType === 'LEG_BYE') return { value: `${ball.extraRuns}lb`, style: 'border border-ball-extra/50 text-ball-extra bg-ball-extra/10' };
  if (ball.batterRuns === 4) return { value: '4', style: 'bg-ball-four text-white' };
  if (ball.batterRuns === 6) return { value: '6', style: 'bg-ball-six text-white' };
  return { value: String(ball.totalRuns), style: 'border border-border-subtle bg-surface-elevated text-ink-primary' };
}

export function MatchCentrePage() {
  const { matchId = 'demo' } = useParams();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<CentreTab>('overview');
  const [engagement, setEngagement] = useState<EngagementTab>('predict');
  const matchQuery = useQuery({
    queryKey: ['match', matchId],
    queryFn: () => apiRequest<MatchDetail>(`/api/matches/${encodeURIComponent(matchId)}`),
    refetchInterval: 15_000,
  });
  const matchEdition = matchQuery.data?.edition;
  const ballsQuery = useQuery({
    queryKey: ['balls', matchId, matchEdition],
    queryFn: () => apiRequest<BallHistory>(`/api/matches/${encodeURIComponent(matchId)}/balls?since=0&edition=${matchEdition}`),
    enabled: matchEdition !== undefined,
  });

  const onDelivery = useCallback((ball: BallEvent) => {
    queryClient.setQueryData<MatchDetail>(['match', matchId], (current) => {
      if (!current) return current;
      return {
        ...current,
        currentInningsNumber: ball.inningsNumber,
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
    queryClient.setQueryData<BallHistory>(['balls', matchId, ball.edition], (history) => {
      if (!history || history.balls.some((item) => item.seq === ball.seq)) return history;
      return { ...history, lastSeq: Math.max(history.lastSeq, ball.seq), balls: [...history.balls, ball].sort((a, b) => a.seq - b.seq) };
    });
  }, [matchId, queryClient]);

  if (matchQuery.isLoading) return <div className="space-y-5"><Skeleton className="h-72 w-full"/><div className="grid gap-5 lg:grid-cols-3"><Skeleton className="h-80 lg:col-span-2"/><Skeleton className="h-80"/></div></div>;
  if (matchQuery.isError || !matchQuery.data) return <ErrorState title="Match centre unavailable" message="We couldn’t load the demo match. Try again in a moment." onRetry={() => void matchQuery.refetch()} />;

  const match = matchQuery.data;
  if (!hasMatchCentreShape(match)) {
    return <ErrorState title="Match data is incomplete" message="The server returned a match without its team details. Check that the API and frontend are running compatible builds." onRetry={() => void matchQuery.refetch()} />;
  }
  const current = match.innings.find((innings) => innings.inningsNumber === match.currentInningsNumber) ?? match.innings[0];
  const firstInnings = match.innings.find((innings) => innings.inningsNumber === 1);
  const colorForTeam = (teamCode?: string) => teamCode === match.teamA.code ? match.teamA.primaryColor : match.teamB.primaryColor;
  const recentBalls = ballsQuery.data?.balls ?? [];
  const currentInningsBalls = current ? recentBalls.filter((ball) => ball.edition === match.edition && ball.inningsNumber === current.inningsNumber) : [];
  const firstInningsBalls = recentBalls.filter((ball) => ball.edition === match.edition && ball.inningsNumber === 1);
  const currentOver = current ? currentInningsBalls
    .filter((ball) => ball.overNumber === Math.floor(current.legalBalls / 6))
    .slice(-6) : [];
  const ballsLeft = current && match.format === 'T20' ? Math.max(0, 120 - current.legalBalls) : null;
  const runsRequired = current && match.targetRuns !== null ? Math.max(0, match.targetRuns - current.runs) : null;
  const situation = match.status === 'LIVE' && match.currentInningsNumber === 2 && runsRequired !== null && ballsLeft !== null
    ? `${current?.battingTeam.code} need ${runsRequired} from ${ballsLeft} balls`
    : current ? `${current.battingTeam.name} innings · ${current.overs} overs` : 'Waiting for first ball';

  return <div className="space-y-5 pb-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[.24em] text-brand">Krikbuzz · Match centre</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight sm:text-4xl">The live picture</h1>
      </div>
      <div className="flex items-center gap-3 text-xs text-ink-tertiary"><span>{match.format} · Match {match.edition}</span><ConnectionStatus/></div>
    </div>

    <section aria-label="Live match scoreboard" className="relative overflow-hidden rounded-md border border-border-strong bg-[#17191d] text-[#f4f1ec] shadow-elevated">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5"><Badge variant={match.status === 'LIVE' ? 'live' : 'neutral'}>{match.status === 'LIVE' ? 'Live match' : match.status.replace('_', ' ')}</Badge><span className="text-xs text-white/55">{match.title}</span></div>
        <div className="flex items-center gap-1.5 text-xs text-white/60"><MapPin className="h-3.5 w-3.5"/>{match.venue}</div>
      </div>
      <div className="grid gap-5 px-4 py-5 sm:grid-cols-[1fr_minmax(220px,1.15fr)_1fr] sm:items-center sm:px-8 sm:py-7">
        <TeamSummary team={match.teamA} innings={match.innings.find((item) => item.battingTeam.code === match.teamA.code)} align="left"/>
        <div className="order-first text-center sm:order-none">
          <p className="text-[10px] font-bold uppercase tracking-[.23em] text-white/50">{current ? `${current.battingTeam.code} batting · innings ${current.inningsNumber}` : 'No innings data'}</p>
          {current ? <div key={`${current.inningsNumber}-${current.runs}-${current.wickets}`} className="score-pop mt-1 flex items-baseline justify-center gap-2.5"><span className="score-display text-6xl font-extrabold tracking-tight sm:text-[5.5rem]">{current.runs}<span className="mx-1 text-white/35">/</span>{current.wickets}</span><span className="font-mono text-base text-white/70">{current.overs}<span className="ml-1 text-xs text-white/45">OV</span></span></div> : <p className="mt-2 font-display text-5xl font-bold">—</p>}
          <p className="mt-2 text-xs font-semibold text-[#f18862]">{match.resultSummary ?? situation}</p>
        </div>
        <TeamSummary team={match.teamB} innings={match.innings.find((item) => item.battingTeam.code === match.teamB.code)} align="right"/>
      </div>
      {firstInnings && current?.inningsNumber === 2 && <div className="mx-4 mb-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-white/10 pt-3 text-xs text-white/65 sm:mx-8"><span>1st innings</span><strong className="font-mono text-white">{firstInnings.battingTeam.code} {firstInnings.runs}/{firstInnings.wickets} ({firstInnings.overs})</strong>{match.targetRuns !== null && <span>Target <strong className="font-mono text-white">{match.targetRuns}</strong></span>}</div>}
      <div className="grid grid-cols-3 border-t border-white/10">
        <HeroMetric label="Current run rate" value={current ? current.crr.toFixed(2) : '—'} icon={<ChartNoAxesColumnIncreasing className="h-3.5 w-3.5"/>}/>
        <HeroMetric label={match.currentInningsNumber === 2 ? 'Required rate' : 'Target'} value={match.currentInningsNumber === 2 ? current?.rrr !== null && current?.rrr !== undefined ? current.rrr.toFixed(2) : '—' : match.targetRuns !== null ? String(match.targetRuns) : '—'} icon={<Target className="h-3.5 w-3.5"/>}/>
        <HeroMetric label={ballsLeft !== null ? 'Balls remaining' : 'Legal balls'} value={ballsLeft !== null ? String(ballsLeft) : current ? String(current.legalBalls) : '—'} icon={<Radio className="h-3.5 w-3.5"/>}/>
      </div>
      <div className="flex flex-col gap-3 border-t border-white/10 bg-black/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-center gap-3"><span className="shrink-0 text-[10px] font-bold uppercase tracking-[.18em] text-white/45">This over</span><div className="flex min-h-8 items-center gap-1.5" aria-label={`${currentOver.length} recorded balls in current over`}>
          {currentOver.length ? currentOver.map((ball) => { const item = formatBall(ball); return <span key={ball.seq} title={`${ball.overDisplay} · ${ball.totalRuns} runs${ball.isWicket ? ' · wicket' : ''}`} className={cn('grid h-8 min-w-8 place-items-center rounded-full px-1.5 font-mono text-xs font-bold tabular-nums', item.style)}>{item.value}</span>; }) : <span className="text-xs text-white/45">No deliveries recorded yet</span>}
        </div></div>
        {current && <p className="text-xs text-white/55">{current.battingTeam.code} {current.runs}/{current.wickets} <span className="mx-1 text-white/25">·</span> over {Math.floor(current.legalBalls / 6) + 1}</p>}
      </div>
    </section>

    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_350px]">
      <section className="min-w-0">
        <nav aria-label="Match sections" className="mb-4 flex gap-1 overflow-x-auto border-b border-border-subtle" role="tablist">
          {centreTabs.map((item) => <button key={item.id} id={`match-tab-${item.id}`} role="tab" aria-selected={tab === item.id} aria-controls="match-tab-panel" onClick={() => setTab(item.id)} className={cn('min-h-11 shrink-0 border-b-2 px-3 text-xs font-bold uppercase tracking-[.12em] transition-colors sm:px-4', tab === item.id ? 'border-brand text-brand' : 'border-transparent text-ink-tertiary hover:text-ink-primary')}>{item.label}</button>)}
        </nav>
        <div id="match-tab-panel" role="tabpanel" aria-labelledby={`match-tab-${tab}`}>
          {tab === 'overview' && <Overview current={current} currentOver={currentOver} inningsBalls={currentInningsBalls} firstInningsBalls={firstInningsBalls} firstInningsTeamCode={firstInnings?.battingTeam.code ?? match.teamA.code} edition={match.edition} firstInningsColor={colorForTeam(firstInnings?.battingTeam.code)} accentColor={colorForTeam(current?.battingTeam.code)}/>}
          {tab === 'scorecard' && <Scorecard key={`${match.id}-${match.currentInningsNumber}`} innings={match.innings} currentInningsNumber={match.currentInningsNumber}/>}
        </div>
        <div className={tab === 'commentary' ? 'mt-4' : undefined}><BallFeed matchId={matchId} edition={match.edition} initialSince={match.lastSeq} onDelivery={onDelivery} visible={tab === 'commentary'}/></div>
      </section>

      <aside className="min-w-0 space-y-4 xl:sticky xl:top-20">
        <Card className="overflow-hidden rounded-md">
          <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
            <div className="flex gap-1" role="tablist" aria-label="Fan actions">
              <button role="tab" aria-selected={engagement === 'predict'} onClick={() => setEngagement('predict')} className={cn('inline-flex min-h-9 items-center gap-1.5 rounded-sm px-2.5 text-[10px] font-bold uppercase tracking-wider', engagement === 'predict' ? 'bg-brand-soft text-brand' : 'text-ink-tertiary')}><Target className="h-3.5 w-3.5"/>Predict</button>
              <button role="tab" aria-selected={engagement === 'chat'} onClick={() => setEngagement('chat')} className={cn('inline-flex min-h-9 items-center gap-1.5 rounded-sm px-2.5 text-[10px] font-bold uppercase tracking-wider', engagement === 'chat' ? 'bg-brand-soft text-brand' : 'text-ink-tertiary')}><MessageCircle className="h-3.5 w-3.5"/>Fan chat</button>
            </div>
            {engagement === 'chat' && <Badge variant="neutral">Live room</Badge>}
          </div>
          <div role="tabpanel" className={engagement === 'chat' ? 'p-2' : 'p-1'}>
            {engagement === 'predict' && current ? <PredictionPanel matchId={matchId} currentInningsNumber={current.inningsNumber as 1|2} legalBalls={current.legalBalls} matchStatus={match.status}/> : engagement === 'predict' ? <EmptyState title="Predictions open at toss" description="Picks will appear when the match innings is live." className="py-10"/> : <ChatPanel matchId={matchId} initialSince={match.lastSeq}/>}
          </div>
        </Card>

        <Card className="rounded-md">
          <div className="flex items-center justify-between px-4 py-3"><div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-ink-tertiary">Match intelligence</p><h2 className="mt-1 font-display text-xl font-bold">Ask the live game</h2></div><span className="grid h-9 w-9 place-items-center rounded-full bg-brand-soft text-brand"><Sparkles className="h-4 w-4"/></span></div>
          <div className="border-t border-border-subtle px-4 py-3"><p className="text-xs leading-relaxed text-ink-secondary">Get verified answers about the score, current players, and match situation.</p><Link to="/ask" className="mt-3 inline-flex min-h-10 items-center gap-2 text-xs font-bold uppercase tracking-wider text-brand">Ask a question <ArrowRight className="h-3.5 w-3.5"/></Link></div>
        </Card>

        <Link to="/leaderboard" className="group flex items-center justify-between border border-border-subtle bg-surface px-4 py-3.5 transition-colors hover:border-brand/50"><div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-surface-elevated text-brand"><Trophy className="h-4 w-4"/></span><span><span className="block text-sm font-semibold">Prediction table</span><span className="block text-xs text-ink-tertiary">See how the fans are doing</span></span></div><ChevronRight className="h-4 w-4 text-ink-tertiary transition-transform group-hover:translate-x-0.5 group-hover:text-brand"/></Link>
      </aside>
    </div>
    <div className="flex items-start gap-2 border-t border-border-subtle pt-3 text-[11px] leading-relaxed text-ink-tertiary"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand"/>Score and player figures come from recorded deliveries. AI commentary is labelled separately and never changes the score.</div>
  </div>;
}

function TeamSummary({ team, innings, align }: { team: MatchDetail['teamA']; innings?: ScorecardInnings; align: 'left' | 'right' }) {
  return <div className={cn('flex items-center gap-3', align === 'right' && 'sm:flex-row-reverse sm:text-right')}><TeamMark code={team.code} color={team.primaryColor} large/><div className={cn('min-w-0', align === 'right' && 'sm:text-right')}><p className="text-[10px] font-bold uppercase tracking-[.2em] text-white/45">{team.shortName}</p><p className="truncate font-display text-lg font-bold sm:text-xl">{team.name}</p>{innings && <p className="mt-1 font-mono text-xs tabular-nums text-white/60">{innings.runs}/{innings.wickets} <span className="font-sans text-white/40">({innings.overs})</span></p>}</div></div>;
}

function HeroMetric({ label, value, icon }: { label: string; value: string; icon: ReactNode }) {
  return <div className="flex min-h-[4.25rem] flex-col justify-center border-r border-white/10 px-3 last:border-r-0 sm:flex-row sm:items-center sm:justify-center sm:gap-2 sm:px-4"><span className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-white/45 sm:text-[10px]">{icon}{label}</span><span className="mt-1 font-mono text-sm font-bold tabular-nums sm:mt-0 sm:text-base">{value}</span></div>;
}

function Overview({ current, currentOver, inningsBalls, firstInningsBalls, firstInningsTeamCode, edition, firstInningsColor, accentColor }: { current?: ScorecardInnings; currentOver: BallEvent[]; inningsBalls: BallEvent[]; firstInningsBalls: BallEvent[]; firstInningsTeamCode: string; edition: number; firstInningsColor: string; accentColor: string }) {
  if (!current) return <EmptyState title="No innings to show yet" description="The match view will fill in when the first innings is created."/>;
  const batterLines = [current.currentStriker, current.currentNonStriker]
    .filter((player): player is NonNullable<typeof player> => player !== null)
    .map((player) => current.battingScorecard.find((batter) => batter.playerId === player.id))
    .filter((batter): batter is BattingLine => batter !== undefined);
  const currentBowler = current.bowlingScorecard.find((bowler) => bowler.name === current.currentBowler?.name);
  return <div className="space-y-4">
    <div className="grid gap-4 md:grid-cols-[minmax(0,1.25fr)_minmax(240px,.75fr)]">
      <Card className="overflow-hidden rounded-md">
        <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3"><div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-ink-tertiary">At the crease</p><h2 className="mt-0.5 font-display text-xl font-bold">{current.battingTeam.name}</h2></div><Badge variant="neutral">Batting</Badge></div>
        <div className="divide-y divide-border-subtle">
          {batterLines.length ? batterLines.map((batter) => {
            const striker = current.currentStriker?.id === batter.playerId;
            return <div key={batter.playerId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3.5"><div className="min-w-0"><p className="truncate text-sm font-semibold">{batter.name}{striker && <span className="ml-1.5 text-brand">*</span>}</p><p className="mt-0.5 truncate text-[11px] text-ink-tertiary">{striker ? 'On strike' : 'At the other end'} · {batter.fours} fours · {batter.sixes} sixes</p></div><div className="text-right"><p className="font-mono text-xl font-bold tabular-nums">{batter.runs}<span className="ml-1 text-xs font-medium text-ink-tertiary">({batter.ballsFaced})</span></p><p className="font-mono text-[10px] tabular-nums text-ink-tertiary">SR {batter.strikeRate.toFixed(1)}</p></div></div>;
          }) : <p className="px-4 py-5 text-sm text-ink-tertiary">Waiting for batters to face a delivery.</p>}
        </div>
      </Card>
      <Card className="overflow-hidden rounded-md">
        <div className="border-b border-border-subtle px-4 py-3"><p className="text-[10px] font-bold uppercase tracking-[.16em] text-ink-tertiary">Current bowler</p><h2 className="mt-0.5 font-display text-xl font-bold">{current.currentBowler?.name ?? 'To be confirmed'}</h2></div>
        {currentBowler ? <div className="grid grid-cols-2 gap-y-4 p-4"><MiniStat label="Overs" value={currentBowler.overs}/><MiniStat label="Wickets" value={String(currentBowler.wickets)}/><MiniStat label="Runs" value={String(currentBowler.runsConceded)}/><MiniStat label="Economy" value={currentBowler.economy.toFixed(2)}/></div> : <p className="px-4 py-5 text-sm text-ink-tertiary">Bowling figures will appear after the first over.</p>}
      </Card>
    </div>

    <RunProgression balls={inningsBalls} firstInningsBalls={firstInningsBalls} firstInningsTeamCode={firstInningsTeamCode} current={current} edition={edition} firstInningsColor={firstInningsColor} accentColor={accentColor}/>
    <Card className="overflow-hidden rounded-md">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-3"><div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-ink-tertiary">Latest recorded deliveries</p><h2 className="mt-0.5 font-display text-xl font-bold">Over {Math.floor(current.legalBalls / 6) + 1}</h2></div><span className="text-xs text-ink-tertiary">This over · newest first</span></div>
      {currentOver.length ? <ol className="divide-y divide-border-subtle">{[...currentOver].reverse().map((ball) => { const label = formatBall(ball); return <li key={ball.seq} className="grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3"><span className="font-mono text-[11px] font-semibold tabular-nums text-ink-tertiary">{ball.overDisplay}</span><span className="min-w-0 text-xs text-ink-secondary"><strong className="text-ink-primary">{ball.bowler.name}</strong> to <strong className="text-ink-primary">{ball.batter.name}</strong>{ball.isWicket ? ` · ${ball.dismissalType.replace('_', ' ').toLowerCase()}` : ball.extraType !== 'NONE' ? ` · ${ball.extraType.toLowerCase().replace('_', ' ')}` : ''}</span><span className={cn('grid h-8 min-w-8 place-items-center rounded-full px-1 font-mono text-xs font-bold tabular-nums', label.style)}>{label.value}</span></li>; })}</ol> : <EmptyState title="First ball is coming up" description="The delivery log will update live as the simulator records each ball." className="py-8"/>}
    </Card>
  </div>;
}

function Scorecard({ innings, currentInningsNumber }: { innings: ScorecardInnings[]; currentInningsNumber: 1 | 2 }) {
  const availableInnings = new Map(innings.map((item) => [item.inningsNumber, item]));
  const initialInnings = availableInnings.has(currentInningsNumber) ? currentInningsNumber : innings[0]?.inningsNumber ?? 1;
  const [selectedInnings, setSelectedInnings] = useState<1 | 2>(initialInnings as 1 | 2);
  const selected = availableInnings.get(selectedInnings);
  if (!innings.length) return <EmptyState title="Scorecard unavailable" description="There are no innings in this match yet."/>;
  return <div className="space-y-3">
    <div role="group" aria-label="Select innings" className="grid grid-cols-2 gap-2">
      {([1, 2] as const).map((number) => {
        const item = availableInnings.get(number);
        const active = number === selectedInnings && item;
        return <button key={number} type="button" disabled={!item} aria-pressed={Boolean(active)} onClick={() => setSelectedInnings(number)} className={cn('flex min-h-[4.5rem] flex-col items-start justify-center border px-3 py-2 text-left transition-colors sm:min-h-20 sm:px-4', active ? 'border-brand bg-brand-soft text-brand' : item ? 'border-border-subtle bg-surface hover:border-brand/50' : 'cursor-not-allowed border-border-subtle bg-surface-muted text-ink-tertiary')}>
          <span className="text-[9px] font-bold uppercase tracking-[.16em]">Innings {number}</span>
          {item ? <span className="mt-1 flex w-full min-w-0 items-center justify-between gap-2"><span className="truncate text-xs font-semibold sm:text-sm">{item.battingTeam.code}</span><span className="font-mono text-xs font-bold tabular-nums sm:text-sm">{item.runs}/{item.wickets} <span className="font-sans text-[9px] font-normal">· {item.overs} ov</span></span></span> : <span className="mt-1 text-[10px]">Not started</span>}
        </button>;
      })}
    </div>
    {selected ? <ScorecardDetails innings={[selected]}/> : <EmptyState title="Innings not available yet" description="This innings scorecard will appear once it starts."/>}
  </div>;
}

function ScorecardDetails({ innings }: { innings: ScorecardInnings[] }) {
  if (!innings.length) return <EmptyState title="Scorecard unavailable" description="There are no innings in this match yet."/>;
  return <div className="space-y-4">{innings.map((item) => <Card key={item.inningsNumber} className="overflow-hidden rounded-md"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-muted px-4 py-3"><div><p className="text-[10px] font-bold uppercase tracking-[.15em] text-ink-tertiary">Innings {item.inningsNumber}</p><h2 className="font-display text-xl font-bold">{item.battingTeam.name}</h2></div><p className="font-mono text-sm font-bold tabular-nums">{item.runs}/{item.wickets} <span className="font-sans text-xs font-normal text-ink-tertiary">({item.overs} ov)</span></p></div>
    <div className="overflow-x-auto"><table className="w-full min-w-[500px] text-left text-xs"><thead className="text-[9px] font-bold uppercase tracking-wider text-ink-tertiary"><tr><th className="px-4 py-2.5">Batter</th><th className="px-2 py-2.5">How out</th><th className="px-2 py-2.5 text-right">R</th><th className="px-2 py-2.5 text-right">B</th><th className="px-2 py-2.5 text-right">4s</th><th className="px-2 py-2.5 text-right">6s</th><th className="px-4 py-2.5 text-right">SR</th></tr></thead><tbody className="divide-y divide-border-subtle">{item.battingScorecard.filter((batter) => batter.isOut || batter.ballsFaced > 0 || item.currentStriker?.id === batter.playerId || item.currentNonStriker?.id === batter.playerId).map((batter) => <tr key={batter.playerId}><td className="px-4 py-3 font-semibold">{batter.name}{(!batter.isOut || item.currentStriker?.id === batter.playerId || item.currentNonStriker?.id === batter.playerId) && <span className="ml-1 text-brand">*</span>}</td><td className="max-w-48 truncate px-2 py-3 text-ink-tertiary">{batter.isOut ? batter.dismissalText ?? 'out' : 'not out'}</td><td className="px-2 py-3 text-right font-bold tabular-nums">{batter.runs}</td><td className="px-2 py-3 text-right tabular-nums text-ink-secondary">{batter.ballsFaced}</td><td className="px-2 py-3 text-right tabular-nums text-ink-secondary">{batter.fours}</td><td className="px-2 py-3 text-right tabular-nums text-ink-secondary">{batter.sixes}</td><td className="px-4 py-3 text-right tabular-nums text-ink-secondary">{batter.strikeRate.toFixed(1)}</td></tr>)}</tbody></table></div>
    {item.bowlingScorecard.length > 0 && <div className="border-t border-border-subtle"><div className="px-4 py-2 text-[9px] font-bold uppercase tracking-wider text-ink-tertiary">{item.bowlingTeam.name} bowling</div><div className="overflow-x-auto"><table className="w-full min-w-[440px] text-left text-xs"><thead className="bg-surface-muted/50 text-[9px] font-bold uppercase tracking-wider text-ink-tertiary"><tr><th className="px-4 py-2">Bowler</th><th className="px-2 py-2 text-right">O</th><th className="px-2 py-2 text-right">M</th><th className="px-2 py-2 text-right">R</th><th className="px-2 py-2 text-right">W</th><th className="px-4 py-2 text-right">Econ</th></tr></thead><tbody className="divide-y divide-border-subtle">{item.bowlingScorecard.map((bowler) => <tr key={bowler.playerId}><td className="px-4 py-2.5 font-semibold">{bowler.name}</td><td className="px-2 py-2.5 text-right tabular-nums">{bowler.overs}</td><td className="px-2 py-2.5 text-right tabular-nums">{bowler.maidens}</td><td className="px-2 py-2.5 text-right tabular-nums">{bowler.runsConceded}</td><td className="px-2 py-2.5 text-right font-bold tabular-nums">{bowler.wickets}</td><td className="px-4 py-2.5 text-right tabular-nums">{bowler.economy.toFixed(2)}</td></tr>)}</tbody></table></div></div>}</Card>)}</div>;
}

function MiniStat({ label, value }: { label: string; value: string }) { return <div><p className="text-[9px] font-bold uppercase tracking-wider text-ink-tertiary">{label}</p><p className="mt-0.5 font-mono text-base font-semibold tabular-nums">{value}</p></div>; }

function RunProgression({ balls, firstInningsBalls, firstInningsTeamCode, current, edition, firstInningsColor, accentColor }: { balls: BallEvent[]; firstInningsBalls: BallEvent[]; firstInningsTeamCode: string; current: ScorecardInnings; edition: number; firstInningsColor: string; accentColor: string }) {
  if (!balls.length && !(current.inningsNumber === 2 && firstInningsBalls.length > 0)) return <Card className="overflow-hidden rounded-md"><div className="border-b border-border-subtle px-4 py-3"><p className="text-[10px] font-bold uppercase tracking-[.16em] text-ink-tertiary">Innings trajectory</p><h2 className="mt-0.5 font-display text-xl font-bold">Runs by delivery</h2></div><EmptyState title="Chart starts with the first ball" description="The innings line is drawn from saved delivery scores as the game moves." className="py-8"/></Card>;
  const points = [{ legalBalls: 0, runs: 0 }, ...balls.map((ball) => ({ legalBalls: ball.score.legalBalls, runs: ball.score.runs }))];
  const firstPoints = [{ legalBalls: 0, runs: 0 }, ...firstInningsBalls.map((ball) => ({ legalBalls: ball.score.legalBalls, runs: ball.score.runs }))];
  const oversLimit = 120;
  const runCeiling = Math.max(50, Math.ceil(Math.max(...points.map((point) => point.runs), ...firstPoints.map((point) => point.runs)) / 50) * 50);
  const left = 30;
  const right = 612;
  const top = 12;
  const bottom = 136;
  const chartPoints = points.map((point) => `${left + (Math.min(oversLimit, point.legalBalls) / oversLimit) * (right - left)},${bottom - (point.runs / runCeiling) * (bottom - top)}`).join(' ');
  const firstChartPoints = firstPoints.map((point) => `${left + (Math.min(oversLimit, point.legalBalls) / oversLimit) * (right - left)},${bottom - (point.runs / runCeiling) * (bottom - top)}`).join(' ');
  const last = points[points.length - 1]!;
  const lastX = left + (Math.min(oversLimit, last.legalBalls) / oversLimit) * (right - left);
  const lastY = bottom - (last.runs / runCeiling) * (bottom - top);
  const yGuides = [0, runCeiling / 2, runCeiling];
  return <Card className="overflow-hidden rounded-md">
    <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border-subtle px-4 py-3"><div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-ink-tertiary">Innings trajectory · edition {edition}</p><h2 className="mt-0.5 font-display text-xl font-bold">Runs by delivery</h2><div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-ink-tertiary"><span className="inline-flex items-center gap-1"><i className="h-0.5 w-3 rounded" style={{ backgroundColor: firstInningsColor }}/>{firstInningsTeamCode} · {current.inningsNumber === 2 ? '1st innings' : 'current innings'} · {firstInningsBalls.at(-1)?.score.runs ?? current.runs}</span>{current.inningsNumber === 2 && <span className="inline-flex items-center gap-1"><i className="h-0.5 w-3 rounded" style={{ backgroundColor: accentColor }}/>{current.battingTeam.code} · 2nd innings · {current.runs}</span>}</div></div><div className="text-right"><p className="text-[9px] font-bold uppercase tracking-wider text-ink-tertiary">Current total</p><p className="font-mono text-lg font-bold tabular-nums">{current.runs}/{current.wickets}</p></div></div>
    <div className="px-2 pb-2 pt-4 sm:px-4"><svg viewBox="0 0 640 164" role="img" aria-label={`${current.battingTeam.name} innings progression: ${current.runs} runs after ${current.overs} overs`} className="h-auto w-full overflow-visible">
      {yGuides.map((value) => { const y = bottom - (value / runCeiling) * (bottom - top); return <g key={value}><line x1={left} x2={right} y1={y} y2={y} stroke="currentColor" className="text-border-subtle" strokeWidth="1" strokeDasharray={value === 0 ? undefined : '3 5'}/><text x={left - 8} y={y + 3} textAnchor="end" className="fill-current text-ink-tertiary" fontSize="9">{value}</text></g>; })}
      <line x1={left} x2={right} y1={bottom} y2={bottom} stroke="currentColor" className="text-border-strong" strokeWidth="1"/>
      {[0, 5, 10, 15, 20].map((over) => { const x = left + (over / 20) * (right - left); return <g key={over}><line x1={x} x2={x} y1={bottom} y2={bottom + 3} stroke="currentColor" className="text-ink-tertiary"/><text x={x} y={bottom + 17} textAnchor="middle" className="fill-current text-ink-tertiary" fontSize="9">{over}</text></g>; })}
      {current.inningsNumber === 2 && firstInningsBalls.length > 0 && <polyline points={firstChartPoints} fill="none" stroke={firstInningsColor} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>}
      <polyline points={chartPoints} fill="none" stroke={accentColor} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
      <circle cx={lastX} cy={lastY} r="5" fill={accentColor} stroke="var(--bg-surface)" strokeWidth="3" vectorEffect="non-scaling-stroke"/>
      <text x={right} y={bottom + 30} textAnchor="end" className="fill-current text-ink-tertiary" fontSize="9">OVERS</text>
    </svg></div>
  </Card>;
}
