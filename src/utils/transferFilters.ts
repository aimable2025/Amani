import type { LocalInterAgencyTransfer } from '../lib/db';

export type TransferPeriodPreset =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'week'
  | 'month'
  | 'custom';

export type TransferDirectionFilter = 'all' | 'outgoing' | 'incoming';

export type TransferStatusFilter = 'all' | LocalInterAgencyTransfer['status'];

export type TransferCurrencyFilter = 'all' | 'USD' | 'CDF';

export type TransferTypeFilter = 'all' | LocalInterAgencyTransfer['transferType'];

export interface TransferFilterState {
  period: TransferPeriodPreset;
  dateFrom: string; // YYYY-MM-DD
  dateTo: string; // YYYY-MM-DD
  status: TransferStatusFilter;
  currency: TransferCurrencyFilter;
  direction: TransferDirectionFilter;
  transferType: TransferTypeFilter;
  agencyId: string; // 'all' ou id d'agence (pour la direction globale ou le sens)
  search: string;
}

export const DEFAULT_TRANSFER_FILTERS: TransferFilterState = {
  period: 'all',
  dateFrom: '',
  dateTo: '',
  status: 'all',
  currency: 'all',
  direction: 'all',
  transferType: 'all',
  agencyId: 'all',
  search: '',
};

const PERIOD_LABELS: Record<TransferPeriodPreset, string> = {
  all: 'Toutes les dates',
  today: "Aujourd'hui",
  yesterday: 'Hier',
  week: 'Cette semaine',
  month: 'Ce mois',
  custom: 'Période personnalisée',
};

const STATUS_LABELS: Record<LocalInterAgencyTransfer['status'], string> = {
  en_attente_validation: 'En attente validation',
  valide: 'Validé',
  recu: 'Reçu',
  rejete: 'Rejeté',
};

const TYPE_LABELS: Record<LocalInterAgencyTransfer['transferType'], string> = {
  argent_physique: 'Argent physique',
  argent_virtuel: 'Argent virtuel',
  ravitaillement: 'Ravitaillement',
};

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0).getTime();
}

function endOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999).getTime();
}

function parseLocalDateInput(value: string, edge: 'start' | 'end'): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return null;
  const dt = new Date(y, m - 1, d);
  return edge === 'start' ? startOfDay(dt) : endOfDay(dt);
}

/**
 * Calcule les bornes temporelles (en ms inclusives) pour un filtre de période donné.
 */
export function resolveTransferPeriodBounds(
  period: TransferPeriodPreset,
  dateFrom: string,
  dateTo: string,
  nowMs = Date.now()
): { from: number | null; to: number | null } {
  const now = new Date(nowMs);
  if (period === 'today') {
    return { from: startOfDay(now), to: endOfDay(now) };
  }
  if (period === 'yesterday') {
    const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    return { from: startOfDay(y), to: endOfDay(y) };
  }
  if (period === 'week') {
    // Semaine ISO : lundi -> aujourd'hui (fin de journée)
    const day = now.getDay();
    const diffToMonday = day === 0 ? 6 : day - 1;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMonday);
    return { from: startOfDay(monday), to: endOfDay(now) };
  }
  if (period === 'month') {
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: startOfDay(first), to: endOfDay(now) };
  }
  if (period === 'custom') {
    return {
      from: parseLocalDateInput(dateFrom, 'start'),
      to: parseLocalDateInput(dateTo, 'end'),
    };
  }
  return { from: null, to: null };
}

/**
 * Indique si au moins un filtre diffère de l'état par défaut.
 */
export function hasActiveTransferFilters(filters: TransferFilterState): boolean {
  return (
    filters.period !== 'all' ||
    Boolean(filters.dateFrom) ||
    Boolean(filters.dateTo) ||
    filters.status !== 'all' ||
    filters.currency !== 'all' ||
    filters.direction !== 'all' ||
    filters.transferType !== 'all' ||
    filters.agencyId !== 'all' ||
    filters.search.trim().length > 0
  );
}

/**
 * Filtre les transferts inter-agences selon la période, le statut, la devise,
 * la nature, l'agence, le sens (entrant/sortant) et la recherche texte.
 */
export function filterTransfers(
  transfers: LocalInterAgencyTransfer[],
  filters: TransferFilterState,
  options?: { referenceAgencyId?: string; nowMs?: number }
): LocalInterAgencyTransfer[] {
  const { from, to } = resolveTransferPeriodBounds(
    filters.period,
    filters.dateFrom,
    filters.dateTo,
    options?.nowMs
  );
  const query = filters.search.trim().toLowerCase();
  const scopeAgencyId =
    filters.agencyId && filters.agencyId !== 'all'
      ? filters.agencyId
      : options?.referenceAgencyId || '';

  return transfers.filter((trf) => {
    const ts = Number(trf.createdAt) || 0;
    if (from !== null && ts < from) return false;
    if (to !== null && ts > to) return false;

    if (filters.status !== 'all' && trf.status !== filters.status) return false;
    if (filters.currency !== 'all' && trf.currency !== filters.currency) return false;
    if (filters.transferType !== 'all' && trf.transferType !== filters.transferType) return false;

    if (filters.agencyId !== 'all') {
      if (filters.direction === 'outgoing') {
        if (trf.sourceAgencyId !== filters.agencyId) return false;
      } else if (filters.direction === 'incoming') {
        if (trf.targetAgencyId !== filters.agencyId) return false;
      } else {
        if (
          trf.sourceAgencyId !== filters.agencyId &&
          trf.targetAgencyId !== filters.agencyId
        ) {
          return false;
        }
      }
    } else if (filters.direction !== 'all' && scopeAgencyId) {
      if (filters.direction === 'outgoing' && trf.sourceAgencyId !== scopeAgencyId) {
        return false;
      }
      if (filters.direction === 'incoming' && trf.targetAgencyId !== scopeAgencyId) {
        return false;
      }
    }

    if (query) {
      const haystack = [
        trf.reference,
        trf.reason,
        trf.sourceAgencyName,
        trf.targetAgencyName,
        trf.initiatedByName,
        trf.operatorOrChannel || '',
        trf.validatedByName || '',
        trf.receivedByName || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
  });
}

function formatDateFr(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Construit une description claire des filtres actifs pour l'en-tête du rapport PDF.
 */
export function buildTransfersFilterDescription(
  filters: TransferFilterState,
  options?: { agencyNameResolver?: (id: string) => string }
): string {
  const parts: string[] = [];

  if (filters.period === 'custom') {
    if (filters.dateFrom && filters.dateTo) {
      parts.push(`Période : du ${formatDateFr(filters.dateFrom)} au ${formatDateFr(filters.dateTo)}`);
    } else if (filters.dateFrom) {
      parts.push(`Période : à partir du ${formatDateFr(filters.dateFrom)}`);
    } else if (filters.dateTo) {
      parts.push(`Période : jusqu'au ${formatDateFr(filters.dateTo)}`);
    }
  } else if (filters.period !== 'all') {
    parts.push(`Période : ${PERIOD_LABELS[filters.period]}`);
  } else {
    parts.push('Période : Toutes les dates');
  }

  if (filters.status !== 'all') {
    parts.push(`Statut : ${STATUS_LABELS[filters.status]}`);
  }
  if (filters.currency !== 'all') {
    parts.push(`Devise : ${filters.currency}`);
  }
  if (filters.transferType !== 'all') {
    parts.push(`Nature : ${TYPE_LABELS[filters.transferType]}`);
  }
  if (filters.agencyId !== 'all') {
    const label = options?.agencyNameResolver
      ? options.agencyNameResolver(filters.agencyId)
      : filters.agencyId;
    parts.push(`Agence : ${label}`);
  }
  if (filters.direction === 'outgoing') {
    parts.push('Sens : Sortants');
  } else if (filters.direction === 'incoming') {
    parts.push('Sens : Entrants');
  }
  if (filters.search.trim()) {
    parts.push(`Recherche : « ${filters.search.trim()} »`);
  }

  return parts.join(' · ');
}
