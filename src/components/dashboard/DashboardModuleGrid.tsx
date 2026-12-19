import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Circle, Square } from 'lucide-react';

export type DashboardGridColumns = 1 | 2 | 3 | 4 | 5;
export type DashboardCardShape = 'square' | 'circle';

export interface DashboardModuleGridContextValue {
  columns: DashboardGridColumns;
  shape: DashboardCardShape;
}

const DEFAULT_STORAGE_KEY = 'ets_amani_dashboard_grid_prefs_v1';
const SYNC_EVENT_NAME = 'ets-amani:dashboard-grid-prefs-change';

const DashboardModuleGridContext = createContext<DashboardModuleGridContextValue>({
  columns: 4,
  shape: 'square',
});

export function useDashboardModuleGridContext(): DashboardModuleGridContextValue {
  return useContext(DashboardModuleGridContext);
}

interface StoredGridPreferences {
  columns?: DashboardGridColumns;
  shape?: DashboardCardShape;
}

function isValidColumns(value: unknown): value is DashboardGridColumns {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}

function isValidShape(value: unknown): value is DashboardCardShape {
  return value === 'square' || value === 'circle';
}

function readStoredPreferences(storageKey: string): StoredGridPreferences {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const prefs: StoredGridPreferences = {};
    if (isValidColumns(parsed.columns)) prefs.columns = parsed.columns;
    if (isValidShape(parsed.shape)) prefs.shape = parsed.shape;
    return prefs;
  } catch {
    return {};
  }
}

function writeStoredPreferences(storageKey: string, prefs: StoredGridPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(prefs));
    window.dispatchEvent(
      new CustomEvent(SYNC_EVENT_NAME, {
        detail: { storageKey, prefs },
      })
    );
  } catch {
    // Ignore storage quota or privacy-mode errors gracefully
  }
}

export interface DashboardModuleGridProps {
  children: ReactNode;
  columns?: DashboardGridColumns;
  shape?: DashboardCardShape;
  onColumnsChange?: (columns: DashboardGridColumns) => void;
  onShapeChange?: (shape: DashboardCardShape) => void;
  gap?: 'small' | 'medium' | 'large';
  layout?: 'grid' | 'list';
  showControls?: boolean;
  storageKey?: string;
  className?: string;
}

// Explicit repeat(N, minmax(0, 1fr)) grid tracks guarantee the selected column count
// is respected across mobile, tablet, and desktop without horizontal overflow.
const columnTrackStyles: Record<DashboardGridColumns, string> = {
  1: 'grid-cols-[minmax(0,1fr)]',
  2: 'grid-cols-[repeat(2,minmax(0,1fr))]',
  3: 'grid-cols-[repeat(3,minmax(0,1fr))]',
  4: 'grid-cols-[repeat(4,minmax(0,1fr))]',
  5: 'grid-cols-[repeat(5,minmax(0,1fr))]',
};

const gapStyles: Record<'small' | 'medium' | 'large', Record<DashboardGridColumns, string>> = {
  small: {
    1: 'gap-1.5',
    2: 'gap-1.5',
    3: 'gap-1.5',
    4: 'gap-1.5',
    5: 'gap-1 sm:gap-1.5',
  },
  medium: {
    1: 'gap-2',
    2: 'gap-2',
    3: 'gap-1.5 sm:gap-2',
    4: 'gap-1.5 sm:gap-2',
    5: 'gap-1.5 sm:gap-2',
  },
  large: {
    1: 'gap-2.5',
    2: 'gap-2.5',
    3: 'gap-2 sm:gap-2.5',
    4: 'gap-2 sm:gap-2.5',
    5: 'gap-1.5 sm:gap-2.5',
  },
};

const COLUMN_OPTIONS: DashboardGridColumns[] = [1, 2, 3, 4, 5];

export default function DashboardModuleGrid({
  children,
  columns = 4,
  shape = 'square',
  onColumnsChange,
  onShapeChange,
  gap = 'medium',
  layout = 'grid',
  showControls = true,
  storageKey = DEFAULT_STORAGE_KEY,
  className = '',
}: DashboardModuleGridProps) {
  const isColumnsControlled = typeof onColumnsChange === 'function';
  const isShapeControlled = typeof onShapeChange === 'function';

  const [storedPrefs, setStoredPrefs] = useState<StoredGridPreferences>(() =>
    readStoredPreferences(storageKey)
  );

  // Re-sync preferences if another grid instance or browser tab updates localStorage
  useEffect(() => {
    setStoredPrefs(readStoredPreferences(storageKey));

    const handleStorage = (event: StorageEvent) => {
      if (event.key === storageKey) {
        setStoredPrefs(readStoredPreferences(storageKey));
      }
    };

    const handleSync = (event: Event) => {
      const custom = event as CustomEvent<{ storageKey?: string; prefs?: StoredGridPreferences }>;
      if (custom.detail?.storageKey === storageKey && custom.detail.prefs) {
        setStoredPrefs(custom.detail.prefs);
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(SYNC_EVENT_NAME, handleSync);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(SYNC_EVENT_NAME, handleSync);
    };
  }, [storageKey]);

  const activeColumns: DashboardGridColumns = isColumnsControlled
    ? columns
    : storedPrefs.columns ?? columns;

  const activeShape: DashboardCardShape = isShapeControlled
    ? shape
    : storedPrefs.shape ?? shape;

  const handleSelectColumns = useCallback(
    (nextColumns: DashboardGridColumns) => {
      const nextPrefs: StoredGridPreferences = {
        columns: nextColumns,
        shape: activeShape,
      };
      setStoredPrefs(nextPrefs);
      writeStoredPreferences(storageKey, nextPrefs);
      if (onColumnsChange) onColumnsChange(nextColumns);
    },
    [activeShape, onColumnsChange, storageKey]
  );

  const handleSelectShape = useCallback(
    (nextShape: DashboardCardShape) => {
      const nextPrefs: StoredGridPreferences = {
        columns: activeColumns,
        shape: nextShape,
      };
      setStoredPrefs(nextPrefs);
      writeStoredPreferences(storageKey, nextPrefs);
      if (onShapeChange) onShapeChange(nextShape);
    },
    [activeColumns, onShapeChange, storageKey]
  );

  const contextValue = useMemo<DashboardModuleGridContextValue>(
    () => ({ columns: activeColumns, shape: activeShape }),
    [activeColumns, activeShape]
  );

  const isList = layout === 'list';

  return (
    <DashboardModuleGridContext.Provider value={contextValue}>
      <div className="w-full min-w-0">
        {showControls && !isList && (
          <div
            className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900"
            role="toolbar"
            aria-label="Préférences de la grille des modules"
          >
            {/* Density selector: 1 to 5 columns */}
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Colonnes
              </span>
              <div
                className="flex items-center gap-0.5 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800"
                role="group"
                aria-label="Nombre de colonnes"
              >
                {COLUMN_OPTIONS.map((option) => {
                  const isActive = activeColumns === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      onClick={() => handleSelectColumns(option)}
                      aria-pressed={isActive}
                      aria-label={`${option} ${option === 1 ? 'colonne' : 'colonnes'}`}
                      className={[
                        'inline-flex h-8 min-w-[30px] items-center justify-center rounded px-1.5 text-[12px] font-semibold tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C58B39]/60 sm:h-7 sm:min-w-[26px]',
                        isActive
                          ? 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C]'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white',
                      ].join(' ')}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Card shape selector: Square vs Circle */}
            <div className="flex items-center gap-1.5">
              <span className="hidden text-[11px] font-medium text-slate-500 dark:text-slate-400 sm:inline whitespace-nowrap">
                Forme
              </span>
              <div
                className="flex items-center gap-0.5 rounded-md bg-slate-100 p-0.5 dark:bg-slate-800"
                role="group"
                aria-label="Forme des cartes"
              >
                <button
                  type="button"
                  onClick={() => handleSelectShape('square')}
                  aria-pressed={activeShape === 'square'}
                  aria-label="Cartes carrées à coins arrondis"
                  className={[
                    'inline-flex h-8 items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C58B39]/60 sm:h-7',
                    activeShape === 'square'
                      ? 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C]'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white',
                  ].join(' ')}
                >
                  <Square className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <span>Carré</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectShape('circle')}
                  aria-pressed={activeShape === 'circle'}
                  aria-label="Cartes circulaires"
                  className={[
                    'inline-flex h-8 items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C58B39]/60 sm:h-7',
                    activeShape === 'circle'
                      ? 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C]'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white',
                  ].join(' ')}
                >
                  <Circle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <span>Cercle</span>
                </button>
              </div>
            </div>
          </div>
        )}

        <div
          className={[
            'grid w-full min-w-0 max-w-full',
            isList
              ? 'grid-cols-[minmax(0,1fr)] gap-1.5 items-stretch'
              : `${columnTrackStyles[activeColumns]} ${gapStyles[gap][activeColumns]} ${
                  activeShape === 'circle' ? 'items-start justify-items-center' : 'items-stretch'
                }`,
            className,
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {children}
        </div>
      </div>
    </DashboardModuleGridContext.Provider>
  );
}
