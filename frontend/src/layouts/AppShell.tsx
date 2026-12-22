import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { CalendarDays, LogIn, LogOut, Radio, Trophy, Sparkles, UserRound, X } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { apiRequest, ApiError } from '../lib/api';
import { BrandMark } from '../components/BrandMark';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { ThemeToggle } from '../components/ThemeToggle';
import { ToastViewport } from '../components/ui/ToastViewport';
import { useConnectionStore } from '../stores/connectionStore';
import { cn } from '../lib/cn';
import { useAuthStore } from '../stores/authStore';
import { useToastStore } from '../stores/toastStore';

const navItems = [
  { to: '/', label: 'Matches', icon: CalendarDays, end: true },
  { to: '/matches/demo', label: 'Match Centre', icon: Radio, end: false },
  { to: '/leaderboard', label: 'Leaderboard', icon: Trophy, end: false },
  { to: '/ask', label: 'Ask the Match', icon: Sparkles, end: false },
];

export function AppShell() {
  const setStatus = useConnectionStore((s) => s.setStatus);
  const { token, user, setSession, clearSession } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [authOpen, setAuthOpen] = useState(false);
  const [isSignup, setIsSignup] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const authDialogRef = useRef<HTMLElement | null>(null);

  const authMutation = useMutation({
    mutationFn: () => apiRequest<{ token: string; user: { id: string; email: string; name: string; role: 'USER' | 'ADMIN' } }>(
      isSignup ? '/api/auth/signup' : '/api/auth/login',
      { method: 'POST', body: isSignup ? { email: email.trim(), password, name: name.trim() } : { email: email.trim(), password } },
    ),
    onSuccess: (result) => {
      setSession(result.token, result.user);
      setAuthOpen(false);
      setPassword('');
      pushToast({ variant: 'success', title: isSignup ? 'Account created' : 'Welcome back', description: `Signed in as ${result.user.name}.` });
    },
    onError: (error) => pushToast({ variant: 'error', title: isSignup ? 'Could not create account' : 'Could not sign in', description: error instanceof ApiError ? error.message : 'Please try again.' }),
  });

  const authErrorMessage = (() => {
    const error = authMutation.error;
    if (!(error instanceof ApiError)) return error ? 'Please check the form and try again.' : null;
    if (Array.isArray(error.details)) {
      const issues = error.details.flatMap((issue) => {
        if (!issue || typeof issue !== 'object' || !('message' in issue)) return [];
        const path = 'path' in issue && typeof issue.path === 'string' ? `${issue.path}: ` : '';
        return [`${path}${String(issue.message)}`];
      });
      if (issues.length) return issues.join(' ');
    }
    return error.message;
  })();

  const submitAuth = (event: FormEvent) => { event.preventDefault(); authMutation.mutate(); };

  useEffect(() => {
    if (!authOpen) return;
    const dialog = authDialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'));
    focusable()[0]?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAuthOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus();
    };
  }, [authOpen]);

  useEffect(() => {
    const syncNetworkStatus = () => {
      setStatus(navigator.onLine ? 'connecting' : 'offline');
    };
    syncNetworkStatus();
    window.addEventListener('online', syncNetworkStatus);
    window.addEventListener('offline', syncNetworkStatus);
    return () => {
      window.removeEventListener('online', syncNetworkStatus);
      window.removeEventListener('offline', syncNetworkStatus);
    };
  }, [setStatus]);

  return (
    <div className="min-h-screen bg-canvas text-ink-primary flex flex-col">
      {/* Persistent Top Header */}
      <header className="sticky top-0 z-40 h-16 border-b border-border-subtle bg-surface/95 backdrop-blur-sm">
        <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-8 min-w-0">
            <NavLink to="/" aria-label="Krikbuzz Live home" className="shrink-0">
              <BrandMark />
            </NavLink>

            {/* Desktop Navigation */}
            <nav aria-label="Primary navigation" className="hidden lg:flex items-center gap-1">
              {navItems.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cn(
                      'inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-xs font-semibold uppercase tracking-wider transition-colors',
                      isActive
                        ? 'bg-brand-soft text-brand border border-brand/25'
                        : 'text-ink-secondary hover:text-ink-primary hover:bg-surface-elevated border border-transparent',
                    )
                  }
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <ConnectionStatus compact />
            <ThemeToggle />
            {token && user ? (
              <div className="flex items-center gap-1 sm:gap-2">
                <NavLink to="/profile" aria-label={`Open ${user.name}'s profile`} title="Your profile" className={({ isActive }) => cn('inline-flex min-h-11 items-center gap-2 rounded-md px-2 transition-colors hover:bg-surface-elevated', isActive && 'bg-brand-soft text-brand')}>
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-soft text-brand"><UserRound className="h-4 w-4"/></span>
                  <span className="block max-w-14 truncate text-[10px] font-semibold sm:max-w-28 sm:text-xs">{user.name}</span>
                </NavLink>
                <button type="button" aria-label="Sign out" title="Sign out" onClick={clearSession} className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-border-subtle text-ink-secondary hover:text-brand"><LogOut className="h-4 w-4"/></button>
              </div>
            ) : <button type="button" onClick={() => setAuthOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-md bg-brand px-3 text-xs font-bold uppercase tracking-wide text-white hover:bg-brand-hover"><LogIn className="h-4 w-4"/><span className="hidden sm:inline">Sign in</span></button>}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-7xl px-4 py-6 pb-24 sm:px-6 lg:px-8 lg:pb-10">
        <Outlet />
      </main>

      {/* Desktop Footer */}
      <footer className="hidden lg:block border-t border-border-subtle bg-surface/50">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4 text-xs text-ink-tertiary lg:px-8">
          <span>Krikbuzz Live — cricket, clearly told.</span>
          <span className="tabular-nums">Every ball. Every story.</span>
        </div>
      </footer>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 inset-x-0 z-40 grid grid-cols-4 border-t border-border-subtle bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {navItems.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex min-h-14 flex-col items-center justify-center gap-1 py-2.5 text-[10px] font-semibold uppercase tracking-wider transition-colors',
                isActive ? 'text-brand border-t-2 border-brand' : 'text-ink-secondary border-t-2 border-transparent',
              )
            }
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            <span className="truncate max-w-full px-1">{label}</span>
          </NavLink>
        ))}
      </nav>

      <ToastViewport />
      {authOpen && <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setAuthOpen(false); }}>
        <section ref={authDialogRef} role="dialog" aria-modal="true" aria-labelledby="auth-title" className="w-full max-w-md border border-border-subtle bg-surface p-5 shadow-modal sm:p-6">
          <div className="mb-5 flex items-start justify-between"><div><p className="text-[10px] font-bold uppercase tracking-[.2em] text-brand">Krikbuzz Live</p><h2 id="auth-title" className="mt-1 font-display text-2xl font-bold">{isSignup ? 'Create your account' : 'Sign in to the stands'}</h2></div><button type="button" aria-label="Close sign in" onClick={() => setAuthOpen(false)} className="grid h-9 w-9 place-items-center border border-border-subtle text-ink-secondary"><X className="h-4 w-4"/></button></div>
          <form onSubmit={submitAuth} className="space-y-3">
            {isSignup && <label className="block text-xs font-semibold text-ink-secondary">Name<input required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className="mt-1.5 h-11 w-full border border-border-subtle bg-canvas px-3 text-sm text-ink-primary"/></label>}
            <label className="block text-xs font-semibold text-ink-secondary">Email<input required type="email" maxLength={254} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1.5 h-11 w-full border border-border-subtle bg-canvas px-3 text-sm text-ink-primary"/></label>
            <label className="block text-xs font-semibold text-ink-secondary">Password<input required minLength={isSignup ? 8 : 1} maxLength={128} title={isSignup ? 'Use 8–128 characters.' : undefined} type="password" autoComplete={isSignup ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1.5 h-11 w-full border border-border-subtle bg-canvas px-3 text-sm text-ink-primary"/></label>
            {authErrorMessage && <p role="alert" className="border border-status-error/30 bg-status-error/10 px-3 py-2 text-xs leading-relaxed text-status-error">{authErrorMessage}</p>}
            <button disabled={authMutation.isPending} className="mt-2 h-11 w-full bg-brand text-sm font-bold text-white disabled:opacity-60">{authMutation.isPending ? 'Please wait…' : isSignup ? 'Create account' : 'Sign in'}</button>
          </form>
          <p className="mt-4 text-center text-xs text-ink-secondary">{isSignup ? 'Already have an account?' : 'New to Krikbuzz?'} <button type="button" onClick={() => { setIsSignup((value) => !value); authMutation.reset(); }} className="font-semibold text-brand underline underline-offset-2">{isSignup ? 'Sign in' : 'Create an account'}</button></p>
        </section>
      </div>}
    </div>
  );
}
