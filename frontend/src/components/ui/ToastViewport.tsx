import { X } from 'lucide-react';
import { useToastStore } from '../../stores/toastStore';
import type { ToastVariant } from '../../stores/toastStore';
import { cn } from '../../lib/cn';

const variantStyles: Record<ToastVariant, string> = {
  info: 'border-border-strong bg-surface text-ink-primary',
  success: 'border-brand/40 bg-surface text-ink-primary',
  warning: 'border-status-warn/40 bg-surface text-ink-primary',
  error: 'border-status-error/40 bg-surface text-ink-primary',
};

export function ToastViewport() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);

  if (toasts.length === 0) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="fixed bottom-20 right-4 z-50 flex flex-col gap-2 w-full max-w-xs md:bottom-5 pointer-events-none"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={cn(
            'pointer-events-auto flex items-start justify-between gap-3 rounded-md border px-4 py-3 shadow-elevated',
            variantStyles[toast.variant],
          )}
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-snug">{toast.title}</p>
            {toast.description && (
              <p className="mt-0.5 text-xs text-ink-secondary leading-relaxed">{toast.description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismiss(toast.id)}
            aria-label="Dismiss notification"
            className="rounded-xs p-0.5 text-ink-tertiary hover:text-ink-primary transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
