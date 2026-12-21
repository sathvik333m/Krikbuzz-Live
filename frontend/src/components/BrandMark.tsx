import { cn } from '../lib/cn';

interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className }: BrandMarkProps) {
  return (
    <span className={cn('inline-flex items-center gap-2.5 select-none', className)}>
      <svg
        width="26"
        height="26"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <circle cx="14" cy="14" r="12" fill="var(--accent-primary)" />
        <path
          d="M9.5 6.5C12.2 10.6 12.2 17.4 9.5 21.5"
          stroke="var(--bg-canvas)"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <path
          d="M18.5 6.5C15.8 10.6 15.8 17.4 18.5 21.5"
          stroke="var(--bg-canvas)"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <circle cx="14" cy="10" r="1" fill="var(--bg-canvas)" />
        <circle cx="14" cy="14" r="1" fill="var(--bg-canvas)" />
        <circle cx="14" cy="18" r="1" fill="var(--bg-canvas)" />
      </svg>
      <span className="flex items-baseline gap-1.5 leading-none">
        <span className="font-display text-xl font-extrabold uppercase tracking-tight text-ink-primary">
          Krikbuzz
        </span>
        <span className="rounded-xs bg-brand-soft px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-brand border border-brand/30">
          Live
        </span>
      </span>
    </span>
  );
}
