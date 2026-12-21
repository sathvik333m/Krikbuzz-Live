import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export type BadgeVariant = 'neutral' | 'live' | 'brand' | 'warn' | 'error' | 'four' | 'six';

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const variantClasses: Record<BadgeVariant, string> = {
  neutral: 'bg-surface-elevated text-ink-secondary border-border-subtle',
  live: 'bg-brand-soft text-brand border-brand/30',
  brand: 'bg-brand text-white border-transparent',
  warn: 'bg-status-warn/15 text-status-warn border-status-warn/30',
  error: 'bg-status-error/15 text-status-error border-status-error/30',
  four: 'bg-ball-four/15 text-ball-four border-ball-four/30',
  six: 'bg-ball-six/15 text-ball-six border-ball-six/30',
};

export function Badge({ variant = 'neutral', className, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-xs border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider tabular-nums',
        variantClasses[variant],
        className,
      )}
      {...props}
    >
      {variant === 'live' && <span className="h-1.5 w-1.5 rounded-full bg-brand animate-pulse" aria-hidden="true" />}
      {children}
    </span>
  );
}
