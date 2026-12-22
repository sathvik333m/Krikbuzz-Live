import { Wifi, WifiOff, RefreshCw } from 'lucide-react';
import { useConnectionStore } from '../stores/connectionStore';
import type { ConnectionStatus as StatusType } from '../stores/connectionStore';
import { cn } from '../lib/cn';

const statusConfig: Record<
  StatusType,
  { label: string; dotClass: string; textClass: string; icon: typeof Wifi }
> = {
  connected: {
    label: 'Live',
    dotClass: 'bg-brand animate-pulse',
    textClass: 'text-ink-primary',
    icon: Wifi,
  },
  connecting: {
    label: 'Standby',
    dotClass: 'bg-ink-tertiary',
    textClass: 'text-ink-secondary',
    icon: Wifi,
  },
  reconnecting: {
    label: 'Reconnecting',
    dotClass: 'bg-status-warn animate-pulse',
    textClass: 'text-status-warn',
    icon: RefreshCw,
  },
  offline: {
    label: 'Offline',
    dotClass: 'bg-status-error',
    textClass: 'text-status-error',
    icon: WifiOff,
  },
};

export function ConnectionStatus({ compact = false }: { compact?: boolean }) {
  const status = useConnectionStore((s) => s.status);
  const config = statusConfig[status];
  const Icon = config.icon;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Connection ${config.label.toLowerCase()}`}
      className={cn('inline-flex items-center gap-2 rounded-full border border-border-subtle bg-surface-elevated px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider', compact && 'gap-0 px-2 sm:gap-2 sm:px-2.5')}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', config.dotClass)} aria-hidden="true" />
      <Icon className={cn('h-3 w-3 hidden sm:block', config.textClass)} aria-hidden="true" />
      <span className={cn(config.textClass, compact && 'hidden sm:inline')}>{config.label}</span>
    </div>
  );
}
