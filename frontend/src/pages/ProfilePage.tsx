import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { ArrowRight, CalendarDays, Check, KeyRound, LogOut, Mail, ShieldCheck, Trophy, UserRound } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { Badge, Card } from '../components/ui';
import { apiRequest, ApiError } from '../lib/api';

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return `${words[0]?.[0] ?? ''}${words.at(-1)?.[0] ?? ''}`.toUpperCase();
  return words[0]?.slice(0, 2).toUpperCase() || 'KB';
}

export function ProfilePage() {
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const clearSession = useAuthStore((state) => state.clearSession);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [formError, setFormError] = useState('');
  const [success, setSuccess] = useState(false);
  const passwordMutation = useMutation({
    mutationFn: () => apiRequest<{ message: string }>('/api/auth/change-password', {
      method: 'POST', token,
      body: { currentPassword, newPassword },
    }),
    onSuccess: () => {
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); setFormError(''); setSuccess(true);
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : 'Could not change your password. Please try again.'),
  });

  const submitPassword = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSuccess(false);
    if (newPassword !== confirmPassword) { setFormError('The new passwords do not match.'); return; }
    if (newPassword.length < 8) { setFormError('Your new password must be at least 8 characters.'); return; }
    setFormError('');
    passwordMutation.mutate();
  };

  if (!user) return <section className="mx-auto max-w-2xl border border-border-subtle bg-surface p-6 sm:p-8"><div className="grid h-12 w-12 place-items-center rounded-full bg-brand-soft text-brand"><UserRound className="h-5 w-5"/></div><h1 className="mt-4 font-display text-2xl font-bold">Your profile</h1><p className="mt-2 text-sm text-ink-secondary">Sign in to view your account details and fan activity.</p><Link to="/" className="mt-5 inline-flex min-h-11 items-center gap-2 bg-brand px-4 text-sm font-bold text-white">Go to matches <ArrowRight className="h-4 w-4"/></Link></section>;

  return <div className="mx-auto max-w-4xl space-y-6">
    <header className="border-b border-border-subtle pb-5"><p className="text-[10px] font-bold uppercase tracking-[.22em] text-brand">Krikbuzz Live · Account</p><h1 className="mt-1 font-display text-3xl font-bold tracking-tight sm:text-4xl">Your profile</h1><p className="mt-2 text-sm text-ink-secondary">Your account details and place in the cricket community.</p></header>

    <Card className="overflow-hidden rounded-md">
      <div className="flex flex-col items-stretch gap-4 border-b border-border-subtle bg-surface-muted p-5 sm:flex-row sm:items-center sm:gap-5 sm:p-7">
        <div className="flex min-w-0 items-center gap-4">
          <div aria-hidden="true" style={{ width: 72, height: 72, flex: '0 0 72px' }} className="grid place-items-center rounded-full border border-white/10 bg-[#1b2823] font-display text-2xl font-bold tracking-wide text-[#d5f46a] shadow-elevated">{initials(user.name)}</div>
          <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="truncate font-display text-2xl font-bold">{user.name}</h2><Badge variant="neutral">{user.role === 'ADMIN' ? 'Administrator' : 'Fan'}</Badge></div><p className="mt-1 truncate text-sm text-ink-secondary">{user.email}</p><p className="mt-2 text-xs text-ink-tertiary">Member profile</p></div>
        </div>
        <button type="button" onClick={clearSession} className="inline-flex min-h-11 items-center justify-center gap-2 self-start border border-border-subtle px-3 text-xs font-bold uppercase tracking-wide text-ink-secondary transition-colors hover:border-status-error/40 hover:text-status-error sm:ml-auto sm:self-auto"><LogOut className="h-4 w-4"/>Sign out</button>
      </div>
      <div className="p-5 sm:p-7"><div className="mb-4 flex items-center gap-2"><UserRound className="h-4 w-4 text-brand"/><h3 className="font-display text-lg font-bold">Account details</h3></div><dl className="divide-y divide-border-subtle border-y border-border-subtle">
        <div className="grid gap-1 py-4 sm:grid-cols-[11rem_1fr] sm:items-center"><dt className="flex items-center gap-2 text-xs font-semibold text-ink-tertiary"><UserRound className="h-3.5 w-3.5"/>Display name</dt><dd className="text-sm font-medium">{user.name}</dd></div>
        <div className="grid gap-1 py-4 sm:grid-cols-[11rem_1fr] sm:items-center"><dt className="flex items-center gap-2 text-xs font-semibold text-ink-tertiary"><Mail className="h-3.5 w-3.5"/>Email address</dt><dd className="break-all text-sm font-medium">{user.email}</dd></div>
        <div className="grid gap-1 py-4 sm:grid-cols-[11rem_1fr] sm:items-center"><dt className="flex items-center gap-2 text-xs font-semibold text-ink-tertiary"><ShieldCheck className="h-3.5 w-3.5"/>Account type</dt><dd className="text-sm font-medium">{user.role === 'ADMIN' ? 'Administrator' : 'Fan account'}</dd></div>
      </dl></div>
    </Card>

    <Card className="overflow-hidden rounded-md">
      <div className="flex items-start gap-3 border-b border-border-subtle px-5 py-4 sm:px-7"><span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-soft text-brand"><KeyRound className="h-4 w-4"/></span><div><h2 className="font-display text-lg font-bold">Change password</h2><p className="mt-1 text-xs leading-relaxed text-ink-tertiary">Confirm your current password before setting a new one. Use at least 8 characters.</p></div></div>
      <form onSubmit={submitPassword} className="space-y-4 p-5 sm:p-7">
        <label className="block text-xs font-semibold text-ink-secondary">Current password<input required autoComplete="current-password" type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} className="mt-1.5 block h-11 w-full border border-border-subtle bg-canvas px-3 text-sm text-ink-primary outline-none transition-colors placeholder:text-ink-tertiary focus:border-brand"/></label>
        <div className="grid gap-4 sm:grid-cols-2"><label className="block text-xs font-semibold text-ink-secondary">New password<input required minLength={8} maxLength={128} autoComplete="new-password" type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} className="mt-1.5 block h-11 w-full border border-border-subtle bg-canvas px-3 text-sm text-ink-primary outline-none transition-colors placeholder:text-ink-tertiary focus:border-brand"/></label><label className="block text-xs font-semibold text-ink-secondary">Confirm new password<input required minLength={8} maxLength={128} autoComplete="new-password" type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-1.5 block h-11 w-full border border-border-subtle bg-canvas px-3 text-sm text-ink-primary outline-none transition-colors placeholder:text-ink-tertiary focus:border-brand"/></label></div>
        {formError && <p role="alert" className="border border-status-error/30 bg-status-error/10 px-3 py-2 text-xs text-status-error">{formError}</p>}
        {success && <p role="status" className="flex items-center gap-2 border border-brand/30 bg-brand-soft px-3 py-2 text-xs text-brand"><Check className="h-4 w-4"/>Password changed successfully.</p>}
        <button type="submit" disabled={passwordMutation.isPending} className="inline-flex min-h-11 w-full items-center justify-center gap-2 bg-brand px-4 text-xs font-bold uppercase tracking-wide text-white transition-colors hover:bg-brand-hover disabled:cursor-wait disabled:opacity-60 sm:w-auto">{passwordMutation.isPending ? 'Updating password…' : 'Update password'}</button>
      </form>
    </Card>

    <section><div className="mb-3"><p className="text-[10px] font-bold uppercase tracking-[.18em] text-ink-tertiary">Your Krikbuzz</p><h2 className="mt-1 font-display text-xl font-bold">Jump back in</h2></div><div className="grid gap-3 sm:grid-cols-2">
      <Link to="/matches/demo" className="group flex min-h-20 items-center justify-between border border-border-subtle bg-surface px-4 py-3 transition-colors hover:border-brand/50"><span className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-full bg-brand-soft text-brand"><CalendarDays className="h-4 w-4"/></span><span><span className="block text-sm font-semibold">Live match centre</span><span className="block text-xs text-ink-tertiary">Follow every delivery</span></span></span><ArrowRight className="h-4 w-4 text-ink-tertiary group-hover:text-brand"/></Link>
      <Link to="/leaderboard" className="group flex min-h-20 items-center justify-between border border-border-subtle bg-surface px-4 py-3 transition-colors hover:border-brand/50"><span className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-full bg-brand-soft text-brand"><Trophy className="h-4 w-4"/></span><span><span className="block text-sm font-semibold">Prediction leaderboard</span><span className="block text-xs text-ink-tertiary">See the fan standings</span></span></span><ArrowRight className="h-4 w-4 text-ink-tertiary group-hover:text-brand"/></Link>
    </div></section>
  </div>;
}
