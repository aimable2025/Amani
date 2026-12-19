import type { LucideIcon } from 'lucide-react';
import { ArrowRight, Lock } from 'lucide-react';
import { useDashboardModuleGridContext } from './DashboardModuleGrid';
import type { DashboardCardShape } from './DashboardModuleGrid';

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
  shape?: DashboardCardShape;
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

const circleMaxWidthByColumns: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: 'max-w-[132px]',
  2: 'max-w-[132px]',
  3: 'max-w-[124px]',
  4: 'max-w-[116px]',
  5: 'max-w-[112px]',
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
  shape: shapeOverride,
  className = '',
}: DashboardModuleCardProps) {
  const { columns, shape: contextShape } = useDashboardModuleGridContext();
  const activeShape: DashboardCardShape = shapeOverride ?? contextShape;
  const isUnavailable = disabled || locked;
  const tileLabel = shortTitle || title;
  const accessibleLabel = [title, badge ? `(${badge})` : '', description || '']
    .filter(Boolean)
    .join(' ');

  const interactiveStateClasses = isUnavailable
    ? 'cursor-not-allowed opacity-60'
    : 'cursor-pointer hover:border-[#C58B39]/70 dark:hover:border-[#C58B39]/60 hover:bg-slate-50/80 dark:hover:bg-slate-800/60 active:scale-[0.98]';

  const surfaceBaseClasses = [
    'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C58B39]/60',
    interactiveStateClasses,
  ];

  // Compact list layout
  if (layout === 'list') {
    const listClasses = [
      'group relative flex min-h-[44px] w-full min-w-0 items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left',
      ...surfaceBaseClasses,
      className,
    ]
      .filter(Boolean)
      .join(' ');

    const inner = (
      <>
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div
            className={[
              'flex h-8 w-8 shrink-0 items-center justify-center',
              activeShape === 'circle' ? 'rounded-[50%]' : 'rounded-md',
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
        <div className="flex shrink-0 items-center gap-1.5">
          {badge && (
            <span
              className={[
                'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide tabular-nums leading-none whitespace-nowrap',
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
      </>
    );

    if (isUnavailable || !onClick) {
      return (
        <div className={listClasses} aria-disabled={isUnavailable} aria-label={accessibleLabel}>
          {inner}
        </div>
      );
    }

    return (
      <button
        type="button"
        onClick={onClick}
        className={listClasses}
        aria-label={accessibleLabel}
        title={description || title}
      >
        {inner}
      </button>
    );
  }

  // Circular grid card: true 50% border-radius on an aspect-square surface
  if (activeShape === 'circle') {
    const useExternalMobileLabel = columns >= 4;
    const isDense = columns >= 4;

    const circleWrapperClasses = [
      'group flex w-full min-w-0 flex-col items-center gap-1 text-center focus-visible:outline-none',
      isUnavailable ? 'cursor-not-allowed' : 'cursor-pointer',
      circleMaxWidthByColumns[columns],
      className,
    ]
      .filter(Boolean)
      .join(' ');

    const circleSurfaceClasses = [
      'relative flex aspect-square w-full flex-col items-center justify-center rounded-[50%]',
      isDense ? 'p-1.5 sm:p-2.5' : 'p-2 sm:p-3',
      'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-150 group-focus-visible:ring-2 group-focus-visible:ring-[#C58B39]/60',
      isUnavailable
        ? 'opacity-60'
        : 'group-hover:border-[#C58B39]/70 dark:group-hover:border-[#C58B39]/60 group-hover:bg-slate-50/80 dark:group-hover:bg-slate-800/60 group-active:scale-[0.97]',
    ].join(' ');

    const circleInner = (
      <>
        <div className={circleSurfaceClasses}>
          {badge && (
            <span
              className={[
                'absolute -top-0.5 right-0 z-10 inline-flex min-w-[18px] items-center justify-center rounded-[9999px] px-1 py-0.5 text-[9px] font-bold tabular-nums leading-none whitespace-nowrap sm:right-1 sm:top-0.5 sm:text-[10px]',
                badgeToneStyles[badgeTone],
              ].join(' ')}
            >
              {badge}
            </span>
          )}

          <div
            className={[
              'flex shrink-0 items-center justify-center rounded-[50%]',
              isDense
                ? 'h-7 w-7 sm:h-8 sm:w-8'
                : columns === 3
                ? 'h-7 w-7 sm:h-9 sm:w-9'
                : 'h-9 w-9 sm:h-10 sm:w-10',
              variantStyles[variant].icon,
            ].join(' ')}
          >
            {locked ? (
              <Lock className={isDense ? 'h-3.5 w-3.5 sm:h-4 sm:w-4' : 'h-4 w-4'} strokeWidth={2} />
            ) : (
              <Icon className={isDense ? 'h-3.5 w-3.5 sm:h-4 sm:w-4' : 'h-4 w-4'} strokeWidth={2} />
            )}
          </div>

          <h3
            className={[
              'mt-1 w-full break-words px-1 text-center font-semibold leading-tight text-slate-900 dark:text-slate-100 group-hover:text-[#C58B39] transition-colors',
              useExternalMobileLabel
                ? 'hidden sm:line-clamp-2 sm:text-[10.5px]'
                : columns === 3
                ? 'line-clamp-2 text-[9.5px] sm:text-[11px]'
                : 'line-clamp-2 text-[11px] sm:text-[12px]',
            ].join(' ')}
          >
            {tileLabel}
          </h3>
        </div>

        {/* Outside caption only on ultra-dense mobile circle grids (4–5 cols) to prevent curved-edge clipping */}
        {useExternalMobileLabel && (
          <span className="line-clamp-1 w-full px-0.5 text-center text-[10px] font-semibold leading-tight text-slate-700 dark:text-slate-200 group-hover:text-[#C58B39] sm:hidden">
            {tileLabel}
          </span>
        )}
      </>
    );

    if (isUnavailable || !onClick) {
      return (
        <div
          className={circleWrapperClasses}
          aria-disabled={isUnavailable}
          aria-label={accessibleLabel}
          title={description || title}
        >
          {circleInner}
        </div>
      );
    }

    return (
      <button
        type="button"
        onClick={onClick}
        className={circleWrapperClasses}
        aria-label={accessibleLabel}
        title={description || title}
      >
        {circleInner}
      </button>
    );
  }

  // Square grid card with subtle uniform border-radius, compact across 1–5 columns
  const isHorizontalSquare = columns === 1 || columns === 2;
  const isCompactSquare = columns >= 4;

  const squareClasses = [
    'group relative flex h-full w-full min-w-0 overflow-hidden rounded-lg text-left',
    isHorizontalSquare
      ? 'min-h-[48px] items-center justify-between gap-2 px-2.5 py-2 sm:px-3'
      : isCompactSquare
      ? 'min-h-[64px] flex-col items-center justify-center gap-1 px-1.5 py-2 text-center sm:min-h-[72px] sm:px-2 sm:py-2.5'
      : 'min-h-[66px] flex-col items-start justify-between gap-1.5 p-2 sm:p-2.5',
    ...surfaceBaseClasses,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const squareContent = isHorizontalSquare ? (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <div
          className={[
            'flex shrink-0 items-center justify-center rounded-md',
            columns === 1 ? 'h-8 w-8' : 'h-7 w-7 sm:h-8 sm:w-8',
            variantStyles[variant].icon,
          ].join(' ')}
        >
          {locked ? (
            <Lock className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2} />
          ) : (
            <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[12px] font-semibold leading-tight text-slate-900 dark:text-slate-100 group-hover:text-[#C58B39] transition-colors sm:text-[13px]">
            {columns === 1 || layout === 'detailed' ? title : tileLabel}
          </h3>
          {description && (
            <p
              className={[
                'mt-0.5 truncate text-[10.5px] leading-snug text-slate-500 dark:text-slate-400 sm:text-[11px]',
                columns === 2 ? 'hidden sm:block' : 'block',
              ].join(' ')}
            >
              {description}
            </p>
          )}
        </div>
      </div>

      {(badge || (showArrow && !locked)) && (
        <div className="flex shrink-0 items-center gap-1.5">
          {badge && (
            <span
              className={[
                'rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none whitespace-nowrap',
                badgeToneStyles[badgeTone],
              ].join(' ')}
            >
              {badge}
            </span>
          )}
          {showArrow && !locked && (
            <ArrowRight className="hidden h-3.5 w-3.5 text-slate-400 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#C58B39] sm:block" />
          )}
        </div>
      )}
    </>
  ) : isCompactSquare ? (
    <>
      {badge && (
        <span
          className={[
            'absolute right-1 top-1 z-10 inline-flex min-w-[16px] items-center justify-center rounded px-1 py-0.5 text-[9px] font-bold tabular-nums leading-none whitespace-nowrap sm:right-1.5 sm:top-1.5 sm:text-[10px]',
            badgeToneStyles[badgeTone],
          ].join(' ')}
        >
          {badge}
        </span>
      )}
      <div
        className={[
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-md sm:h-8 sm:w-8',
          variantStyles[variant].icon,
        ].join(' ')}
      >
        {locked ? (
          <Lock className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2} />
        ) : (
          <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2} />
        )}
      </div>
      <div className="w-full min-w-0">
        <h3
          className={[
            'w-full break-words line-clamp-2 font-semibold leading-tight text-slate-900 dark:text-slate-100 group-hover:text-[#C58B39] transition-colors',
            columns === 5 ? 'text-[9.5px] sm:text-[11px] lg:text-[12px]' : 'text-[10px] sm:text-[11.5px] lg:text-[12px]',
          ].join(' ')}
        >
          {layout === 'detailed' ? title : tileLabel}
        </h3>
        {description && columns === 4 && (
          <p className="mt-0.5 hidden truncate text-[10.5px] leading-snug text-slate-500 dark:text-slate-400 lg:block">
            {description}
          </p>
        )}
      </div>
    </>
  ) : (
    // 3 columns balanced compact square tile
    <>
      <div className="flex w-full items-start justify-between gap-1.5">
        <div
          className={[
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-md sm:h-8 sm:w-8',
            variantStyles[variant].icon,
          ].join(' ')}
        >
          {locked ? (
            <Lock className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2} />
          ) : (
            <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" strokeWidth={2} />
          )}
        </div>
        {(badge || (showArrow && !locked)) && (
          <div className="flex shrink-0 items-center gap-1">
            {badge && (
              <span
                className={[
                  'rounded px-1 py-0.5 text-[9.5px] font-semibold tabular-nums leading-none whitespace-nowrap sm:px-1.5 sm:text-[10px]',
                  badgeToneStyles[badgeTone],
                ].join(' ')}
              >
                {badge}
              </span>
            )}
            {showArrow && !locked && (
              <ArrowRight className="hidden h-3.5 w-3.5 text-slate-400 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#C58B39] sm:block" />
            )}
          </div>
        )}
      </div>
      <div className="w-full min-w-0">
        <h3 className="truncate text-[11px] font-semibold leading-tight text-slate-900 dark:text-slate-100 group-hover:text-[#C58B39] transition-colors sm:text-[12.5px]">
          {layout === 'detailed' ? title : tileLabel}
        </h3>
        {description && (
          <p className="mt-0.5 hidden truncate text-[10.5px] leading-snug text-slate-500 dark:text-slate-400 sm:block sm:text-[11px]">
            {description}
          </p>
        )}
      </div>
    </>
  );

  if (isUnavailable || !onClick) {
    return (
      <div
        className={squareClasses}
        aria-disabled={isUnavailable}
        aria-label={accessibleLabel}
        title={description || title}
      >
        {squareContent}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className={squareClasses}
      aria-label={accessibleLabel}
      title={description || title}
    >
      {squareContent}
    </button>
  );
}
