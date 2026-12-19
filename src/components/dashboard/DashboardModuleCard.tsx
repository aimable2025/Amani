import type { LucideIcon } from 'lucide-react';
import { ArrowRight, Lock } from 'lucide-react';

export type DashboardBadgeTone = 'neutral' | 'warning' | 'danger' | 'success';

export interface DashboardModuleCardProps {
  title: string;
  shortTitle?: string;
  description?: string;
  icon: LucideIcon;
  onClick?: () => void;
  disabled?: boolean;
  locked?: boolean;
  badge?: string;
  badgeTone?: DashboardBadgeTone;
  variant?: 'default' | 'primary' | 'success' | 'warning' | 'danger';
  showArrow?: boolean;
  layout?: 'tile' | 'list' | 'detailed';
  className?: string;
}

const variantStyles = {
  default: {
    icon: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  },
  primary: {
    icon: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
  },
  success: {
    icon: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  },
  warning: {
    icon: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  },
  danger: {
    icon: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  },
};

const badgeToneStyles: Record<DashboardBadgeTone, string> = {
  neutral:
    'bg-slate-100 text-slate-600 border border-slate-200/90 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700/80',
  warning:
    'bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/85 dark:text-amber-200 dark:border-amber-700/80',
  danger:
    'bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-950/85 dark:text-rose-200 dark:border-rose-700/80',
  success:
    'bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/85 dark:text-emerald-200 dark:border-emerald-700/80',
};

export default function DashboardModuleCard({
  title,
  shortTitle,
  description,
  icon: Icon,
  onClick,
  disabled = false,
  locked = false,
  badge,
  badgeTone = 'neutral',
  variant = 'default',
  showArrow = true,
  layout = 'tile',
  className = '',
}: DashboardModuleCardProps) {
  const isUnavailable = disabled || locked;
  const tileLabel = shortTitle || title;

  const baseCardClasses = [
    'group relative w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C58B39]/60',
    isUnavailable
      ? 'cursor-not-allowed opacity-60'
      : 'hover:border-[#C58B39]/60 dark:hover:border-[#C58B39]/50 hover:bg-slate-50/70 dark:hover:bg-slate-800/50',
  ];

  if (layout === 'list') {
    const listClasses = [
      ...baseCardClasses,
      'flex min-h-[44px] items-center justify-between gap-3 px-3 py-2.5',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    const inner = (
      <>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div
            className={[
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-md',
              variantStyles[variant].icon,
            ].join(' ')}
          >
            {locked ? (
              <Lock className="h-4 w-4" strokeWidth={2} />
            ) : (
              <Icon className="h-4 w-4" strokeWidth={2} />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[13px] font-semibold leading-tight text-slate-900 dark:text-slate-100 group-hover:text-[#C58B39] transition-colors">
              {title}
            </h3>
            {description && (
              <p className="mt-0.5 truncate text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                {description}
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {badge && (
            <span
              className={[
                'rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide tabular-nums leading-none',
                badgeToneStyles[badgeTone],
              ].join(' ')}
            >
              {badge}
            </span>
          )}
          {showArrow && !locked && (
            <ArrowRight className="h-4 w-4 text-slate-400 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#C58B39]" />
          )}
        </div>
      </>
    );

    if (isUnavailable || !onClick) {
      return (
        <div className={listClasses} aria-disabled={isUnavailable}>
          {inner}
        </div>
      );
    }

    return (
      <button type="button" onClick={onClick} className={listClasses}>
        {inner}
      </button>
    );
  }

  // Compact responsive grid card (tile / detailed)
  const cardClasses = [
    ...baseCardClasses,
    'flex h-full min-h-[48px] items-center p-3 sm:items-stretch',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const cardContent = (
    <div className="grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-2.5 gap-y-2 sm:grid-cols-[auto_1fr] sm:items-start">
      <div
        className={[
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-md',
          variantStyles[variant].icon,
        ].join(' ')}
      >
        {locked ? (
          <Lock className="h-4 w-4" strokeWidth={2} />
        ) : (
          <Icon className="h-4 w-4" strokeWidth={2} />
        )}
      </div>

      <div className="min-w-0 sm:col-span-2 sm:row-start-2">
        <h3 className="truncate text-[13px] font-semibold leading-tight text-slate-900 dark:text-slate-100 group-hover:text-[#C58B39] transition-colors">
          {layout === 'detailed' ? title : tileLabel}
        </h3>
        {description && (
          <p className="mt-0.5 line-clamp-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
            {description}
          </p>
        )}
      </div>

      {(badge || (showArrow && !locked)) && (
        <div className="flex shrink-0 items-center gap-1.5 sm:col-start-2 sm:row-start-1 sm:self-center sm:justify-self-end">
          {badge && (
            <span
              className={[
                'rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none whitespace-nowrap',
                badgeToneStyles[badgeTone],
              ].join(' ')}
            >
              {badge}
            </span>
          )}
          {showArrow && !locked && (
            <ArrowRight className="h-3.5 w-3.5 text-slate-400 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#C58B39]" />
          )}
        </div>
      )}
    </div>
  );

  if (isUnavailable || !onClick) {
    return (
      <div className={cardClasses} aria-disabled={isUnavailable} title={description || title}>
        {cardContent}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className={cardClasses}
      title={description || title}
    >
      {cardContent}
    </button>
  );
}
