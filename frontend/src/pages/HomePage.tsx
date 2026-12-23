import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight, CalendarDays, ChevronRight, MapPin, Radio, Trophy } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '../components/ui';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { cn } from '../lib/cn';

interface MatchListItem {
  id: string;
  title: string;
  format: string;
  venue: string;
  status: string;
  edition: number;
  isDemo: boolean;
  simEnabled: boolean;
  targetRuns: number | null;
  resultSummary: string | null;
  teamA: { code: string; name: string; shortName: string; primaryColor: string };
  teamB: { code: string; name: string; shortName: string; primaryColor: string };
  currentInnings: { battingTeamCode: string; runs: number; wickets: number; overs: string; crr: number; rrr: number | null } | null;
}
interface MatchesResponse { matches: MatchListItem[] }

function hasTeam(value: unknown): value is MatchListItem['teamA'] {
  if (!value || typeof value !== 'object') return false;
  const team = value as Partial<MatchListItem['teamA']>;
  return typeof team.code === 'string' && typeof team.name === 'string'
    && typeof team.shortName === 'string' && typeof team.primaryColor === 'string';
}

function isMatchListItem(value: unknown): value is MatchListItem {
  if (!value || typeof value !== 'object') return false;
  const match = value as Partial<MatchListItem>;
  return typeof match.id === 'string' && hasTeam(match.teamA) && hasTeam(match.teamB);
}

function Mark({ code, color }: { code: string; color: string }) {
  return <span className="grid h-11 w-11 place-items-center rounded-full border border-white/20 font-display text-sm font-bold text-white" style={{ background: color }}>{code.slice(0, 3)}</span>;
}

export function HomePage() {
  const matchesQuery = useQuery({ queryKey: ['matches'], queryFn: () => apiRequest<MatchesResponse>('/api/matches'), refetchInterval: 10_000 });
  const rawMatches = matchesQuery.data?.matches;
  const hasInvalidMatch = Array.isArray(rawMatches) && rawMatches.some((match) => !isMatchListItem(match));
  const matches = Array.isArray(rawMatches) ? rawMatches.filter(isMatchListItem) : [];
  const featured = matches.find((match) => match.isDemo) ?? matches.find((match) => match.status === 'LIVE');
  const otherMatches = matches.filter((match) => match.id !== featured?.id);

  return <div className="space-y-8 pb-5">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border-subtle pb-5">
      <div><p className="text-[10px] font-bold uppercase tracking-[.24em] text-brand">Krikbuzz · The cricket desk</p><h1 className="mt-1 font-display text-4xl font-bold tracking-tight sm:text-5xl">Follow the game.</h1><p className="mt-2 max-w-xl text-sm leading-relaxed text-ink-secondary">Scores, every delivery, and the moments that move a match.</p></div>
      <ConnectionStatus/>
    </header>

    <section aria-labelledby="featured-match-heading">
      <div className="mb-3 flex items-center justify-between"><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-ink-tertiary">Featured · live from the demo ground</p><h2 id="featured-match-heading" className="mt-1 font-display text-2xl font-bold">The match, as it happens</h2></div><Radio className="h-5 w-5 text-brand"/></div>
      {matchesQuery.isLoading ? <Skeleton className="h-72 w-full"/> : matchesQuery.isError ? <ErrorState title="Matches couldn’t load" message="The match directory is unavailable right now." onRetry={() => void matchesQuery.refetch()}/> : hasInvalidMatch ? <ErrorState title="Match data is incomplete" message="The server returned a match without its team details. Check that the API and frontend are running compatible builds." onRetry={() => void matchesQuery.refetch()}/> : featured ? <FeaturedMatch match={featured}/> : <Card className="rounded-md"><EmptyState title="No featured match" description="There are no live matches in the match centre yet."/></Card>}
    </section>

    <section aria-labelledby="match-list-heading">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-ink-tertiary">From the database</p><h2 id="match-list-heading" className="mt-1 font-display text-2xl font-bold">More matches</h2></div><span className="text-xs text-ink-tertiary">{matchesQuery.data ? `${matchesQuery.data.matches.length} listed` : 'Loading schedule'}</span></div>
      {matchesQuery.isLoading ? <div className="grid gap-3 md:grid-cols-2">{[0,1].map((item) => <Skeleton key={item} className="h-32 w-full"/>)}</div> : otherMatches.length ? <div className="grid gap-3 md:grid-cols-2">{otherMatches.map((match) => <MatchRow key={match.id} match={match}/>)}</div> : !matchesQuery.isError && <Card className="rounded-md"><EmptyState icon={<CalendarDays className="h-4 w-4"/>} title="No other fixtures yet" description="The seeded match centre currently has one featured game."/></Card>}
    </section>

    <div className="grid gap-3 sm:grid-cols-2"><Link to="/leaderboard" className="group flex min-h-16 items-center justify-between border border-border-subtle bg-surface px-4 py-3 transition-colors hover:border-brand/50"><span className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-surface-elevated text-brand"><Trophy className="h-4 w-4"/></span><span><span className="block text-sm font-semibold">Prediction leaderboard</span><span className="block text-xs text-ink-tertiary">See the fans’ standings</span></span></span><ChevronRight className="h-4 w-4 text-ink-tertiary group-hover:text-brand"/></Link><Link to="/ask" className="group flex min-h-16 items-center justify-between border border-border-subtle bg-surface px-4 py-3 transition-colors hover:border-brand/50"><span className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-brand-soft text-brand"><span className="font-display font-bold">AI</span></span><span><span className="block text-sm font-semibold">Ask the match</span><span className="block text-xs text-ink-tertiary">Get an answer from verified match data</span></span></span><ChevronRight className="h-4 w-4 text-ink-tertiary group-hover:text-brand"/></Link></div>
    <p className="border-t border-border-subtle pt-3 text-[11px] text-ink-tertiary">This directory shows matches stored by this installation. It does not include a third-party real-world cricket schedule.</p>
  </div>;
}

function FeaturedMatch({ match }: { match: MatchListItem }) {
  const live = match.status === 'LIVE';
  const innings = match.currentInnings;
  const otherCode = innings?.battingTeamCode === match.teamA.code ? match.teamB.code : match.teamA.code;
  const chaseSituation = innings && innings.rrr !== null && match.targetRuns !== null
    ? `${innings.battingTeamCode} require ${Math.max(0, match.targetRuns - innings.runs)} runs · RRR ${innings.rrr.toFixed(2)}`
    : innings ? `${innings.battingTeamCode} batting · ${innings.overs} overs` : 'Match hasn’t started';
  return <article className="overflow-hidden rounded-md border border-border-strong bg-[#17191d] text-[#f4f1ec] shadow-elevated">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3 sm:px-6"><div className="flex items-center gap-2"><Badge variant={live ? 'live' : 'neutral'}>{live ? 'Live' : match.status.replace('_',' ')}</Badge><span className="text-xs text-white/55">{match.format} · Edition {match.edition}</span>{match.simEnabled && <span className="text-[9px] font-bold uppercase tracking-wider text-white/35">Demo broadcast</span>}</div><span className="inline-flex items-center gap-1.5 text-xs text-white/55"><MapPin className="h-3.5 w-3.5"/>{match.venue}</span></div>
    <div className="grid gap-5 px-4 py-5 sm:grid-cols-[1fr_minmax(220px,1.15fr)_1fr] sm:items-center sm:px-8 sm:py-7">
      <LandingTeam team={match.teamA} innings={match.currentInnings?.battingTeamCode === match.teamA.code ? match.currentInnings : undefined}/>
      <div className="order-first text-center sm:order-none"><p className="text-[10px] font-bold uppercase tracking-[.2em] text-white/40">{match.title}</p>{innings ? <p className="score-display mt-1 text-6xl font-extrabold sm:text-[5rem]">{innings.runs}<span className="mx-1 text-white/35">/</span>{innings.wickets}<span className="ml-2 align-baseline font-mono text-sm font-medium text-white/60">{innings.overs} ov</span></p> : <p className="mt-2 font-display text-4xl font-bold">—</p>}<p className="mt-2 text-xs font-semibold text-[#f18862]">{match.resultSummary ?? chaseSituation}</p></div>
      <LandingTeam team={match.teamB} innings={match.currentInnings?.battingTeamCode === match.teamB.code ? match.currentInnings : undefined} align="right"/>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-black/10 px-4 py-3 sm:px-6"><span className="text-xs text-white/45">{otherCode} · match story and scorecard</span><Link to={`/matches/${encodeURIComponent(match.id)}`} className="inline-flex min-h-10 items-center gap-2 rounded-sm bg-brand px-4 text-xs font-bold uppercase tracking-wider text-white transition-colors hover:bg-brand-hover">Open match centre <ArrowUpRight className="h-3.5 w-3.5"/></Link></div>
  </article>;
}

function LandingTeam({ team, innings, align }: { team: MatchListItem['teamA']; innings?: MatchListItem['currentInnings']; align?: 'right' }) {
  return <div className={cn('flex items-center gap-3', align === 'right' && 'sm:flex-row-reverse sm:text-right')}><Mark code={team.code} color={team.primaryColor}/><div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-white/40">{team.shortName}</p><p className="font-display text-lg font-bold sm:text-xl">{team.name}</p>{innings && <p className="mt-1 text-xs text-white/60">{innings.runs}/{innings.wickets} · {innings.overs} ov</p>}</div></div>;
}

function MatchRow({ match }: { match: MatchListItem }) {
  const innings = match.currentInnings;
  return <Link to={`/matches/${encodeURIComponent(match.id)}`} className="group flex min-h-32 flex-col justify-between border border-border-subtle bg-surface p-4 transition-colors hover:border-brand/50"><div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><Badge variant={match.status === 'LIVE' ? 'live' : 'neutral'}>{match.status.replace('_',' ')}</Badge><span className="text-[10px] font-bold uppercase tracking-wider text-ink-tertiary">{match.format}</span></div><ChevronRight className="h-4 w-4 text-ink-tertiary transition-transform group-hover:translate-x-0.5 group-hover:text-brand"/></div><div className="mt-4 flex items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-2.5"><Mark code={match.teamA.code} color={match.teamA.primaryColor}/><div className="min-w-0"><p className="truncate text-sm font-semibold">{match.teamA.name}</p><p className="truncate text-xs text-ink-tertiary">{match.teamB.name}</p></div></div><div className="shrink-0 text-right">{innings && <p className="font-mono text-base font-bold tabular-nums">{innings.runs}/{innings.wickets}</p>}<p className="text-[10px] text-ink-tertiary">{innings ? `${innings.overs} ov` : match.venue}</p></div></div></Link>;
}
