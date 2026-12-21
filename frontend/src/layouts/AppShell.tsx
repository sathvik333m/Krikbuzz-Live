import { useEffect } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { Radio, Trophy, Sparkles } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { ThemeToggle } from '../components/ThemeToggle';
import { ToastViewport } from '../components/ui/ToastViewport';
import { useConnectionStore } from '../stores/connectionStore';
import { cn } from '../lib/cn';

const navItems = [
  { to: '/', label: 'Match Centre', icon: Radio, end: true },
  { to: '/leaderboard', label: 'Leaderboard', icon: Trophy, end: false },
  { to: '/ask', label: 'Ask the Match', icon: Sparkles, end: false },
];

export function AppShell() {
  const setStatus = useConnectionStore((s) => s.setStatus);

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
            <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1">
              {navItems.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cn(
                      'inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold uppercase tracking-wider transition-colors',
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
            <ConnectionStatus />
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-7xl px-4 py-6 pb-24 sm:px-6 lg:px-8 md:pb-10">
        <Outlet />
      </main>

      {/* Desktop Footer */}
      <footer className="hidden md:block border-t border-border-subtle bg-surface/50">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4 text-xs text-ink-tertiary lg:px-8">
          <span>Krikbuzz Live — Real-time editorial cricket match centre</span>
          <span className="tabular-nums">Phase 1 Foundation</span>
        </div>
      </footer>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 inset-x-0 z-40 grid grid-cols-3 border-t border-border-subtle bg-surface md:hidden"
      >
        {navItems.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex flex-col items-center justify-center gap-1 py-2.5 text-[10px] font-semibold uppercase tracking-wider transition-colors',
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
    </div>
  );
}
