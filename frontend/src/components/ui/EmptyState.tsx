import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center rounded-lg border border-dashed border-border-strong bg-surface-muted/40 px-6 py-12',
        className,
      )}
    >
      {icon && (
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-md border border-border-subtle bg-surface text-ink-secondary">
          {icon}
        </div>
      )}
      <h3 className="text-base font-semibold text-ink-primary">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-ink-secondary leading-relaxed">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
