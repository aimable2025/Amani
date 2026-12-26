import { describe, expect, it } from 'vitest';
import type { LocalInterAgencyTransfer } from '../../lib/db';
import {
  buildTransfersFilterDescription,
  DEFAULT_TRANSFER_FILTERS,
  filterTransfers,
  hasActiveTransferFilters,
} from '../transferFilters';

function makeTransfer(overrides: Partial<LocalInterAgencyTransfer>): LocalInterAgencyTransfer {
  return {
    id: overrides.id || 'trf-1',
    reference: overrides.reference || 'TRF-2026-001',
    transferType: overrides.transferType || 'argent_physique',
    sourceAgencyId: overrides.sourceAgencyId || 'ag-1',
    sourceAgencyName: overrides.sourceAgencyName || 'Agence Gombe',
    targetAgencyId: overrides.targetAgencyId || 'ag-2',
    targetAgencyName: overrides.targetAgencyName || 'Agence Matete',
    amount: overrides.amount ?? 1000,
    currency: overrides.currency || 'USD',
    operatorOrChannel: overrides.operatorOrChannel || 'Convoyage',
    reason: overrides.reason || 'Ravitaillement guichet',
    status: overrides.status || 'en_attente_validation',
    initiatedBy: overrides.initiatedBy || 'u-1',
    initiatedByName: overrides.initiatedByName || 'Jean Mukendi',
    initiatedByRole: overrides.initiatedByRole || 'agent',
    syncStatus: overrides.syncStatus || 'synced',
    createdAt: overrides.createdAt ?? new Date(2026, 11, 25, 10, 0, 0).getTime(),
    updatedAt: overrides.updatedAt ?? new Date(2026, 11, 25, 10, 0, 0).getTime(),
  };
}

describe('transferFilters', () => {
  // 25 déc. 2026 à 14:00 (heure locale)
  const NOW = new Date(2026, 11, 25, 14, 0, 0).getTime();

  const sample: LocalInterAgencyTransfer[] = [
    makeTransfer({
      id: 'today-usd-out',
      reference: 'TRF-TODAY-1',
      currency: 'USD',
      amount: 500,
      status: 'recu',
      transferType: 'argent_physique',
      sourceAgencyId: 'ag-1',
      targetAgencyId: 'ag-2',
      createdAt: new Date(2026, 11, 25, 9, 30, 0).getTime(),
    }),
    makeTransfer({
      id: 'yesterday-cdf-in',
      reference: 'TRF-YEST-1',
      currency: 'CDF',
      amount: 250000,
      status: 'valide',
      transferType: 'argent_virtuel',
      sourceAgencyId: 'ag-3',
      targetAgencyId: 'ag-1',
      reason: 'Flotte Airtel Money',
      createdAt: new Date(2026, 11, 24, 16, 15, 0).getTime(),
    }),
    makeTransfer({
      id: 'last-month-usd',
      reference: 'TRF-OLD-1',
      currency: 'USD',
      amount: 1200,
      status: 'rejete',
      transferType: 'ravitaillement',
      sourceAgencyId: 'ag-2',
      targetAgencyId: 'ag-3',
      initiatedByName: 'Marie Kabila',
      createdAt: new Date(2026, 10, 12, 11, 0, 0).getTime(),
    }),
  ];

  it('retourne tout sans filtre actif', () => {
    expect(hasActiveTransferFilters(DEFAULT_TRANSFER_FILTERS)).toBe(false);
    expect(filterTransfers(sample, DEFAULT_TRANSFER_FILTERS, { nowMs: NOW })).toHaveLength(3);
  });

  it('filtre par période (today, yesterday, month, custom)', () => {
    const today = filterTransfers(sample, { ...DEFAULT_TRANSFER_FILTERS, period: 'today' }, { nowMs: NOW });
    expect(today.map((t) => t.id)).toEqual(['today-usd-out']);

    const yesterday = filterTransfers(
      sample,
      { ...DEFAULT_TRANSFER_FILTERS, period: 'yesterday' },
      { nowMs: NOW }
    );
    expect(yesterday.map((t) => t.id)).toEqual(['yesterday-cdf-in']);

    const month = filterTransfers(sample, { ...DEFAULT_TRANSFER_FILTERS, period: 'month' }, { nowMs: NOW });
    expect(month.map((t) => t.id)).toEqual(['today-usd-out', 'yesterday-cdf-in']);

    const custom = filterTransfers(
      sample,
      { ...DEFAULT_TRANSFER_FILTERS, period: 'custom', dateFrom: '2026-11-01', dateTo: '2026-11-30' },
      { nowMs: NOW }
    );
    expect(custom.map((t) => t.id)).toEqual(['last-month-usd']);
  });

  it('filtre par statut, devise et nature combinés', () => {
    const res = filterTransfers(
      sample,
      {
        ...DEFAULT_TRANSFER_FILTERS,
        status: 'valide',
        currency: 'CDF',
        transferType: 'argent_virtuel',
      },
      { nowMs: NOW }
    );
    expect(res.map((t) => t.id)).toEqual(['yesterday-cdf-in']);
  });

  it('filtre par sens entrant/sortant pour une agence de référence', () => {
    const outgoing = filterTransfers(
      sample,
      { ...DEFAULT_TRANSFER_FILTERS, direction: 'outgoing' },
      { referenceAgencyId: 'ag-1', nowMs: NOW }
    );
    expect(outgoing.map((t) => t.id)).toEqual(['today-usd-out']);

    const incoming = filterTransfers(
      sample,
      { ...DEFAULT_TRANSFER_FILTERS, direction: 'incoming' },
      { referenceAgencyId: 'ag-1', nowMs: NOW }
    );
    expect(incoming.map((t) => t.id)).toEqual(['yesterday-cdf-in']);
  });

  it('filtre par agence explicite et sens (vue globale DG)', () => {
    const allAg3 = filterTransfers(
      sample,
      { ...DEFAULT_TRANSFER_FILTERS, agencyId: 'ag-3' },
      { nowMs: NOW }
    );
    expect(allAg3.map((t) => t.id)).toEqual(['yesterday-cdf-in', 'last-month-usd']);

    const incomingAg3 = filterTransfers(
      sample,
      { ...DEFAULT_TRANSFER_FILTERS, agencyId: 'ag-3', direction: 'incoming' },
      { nowMs: NOW }
    );
    expect(incomingAg3.map((t) => t.id)).toEqual(['last-month-usd']);
  });

  it('filtre par recherche texte et génère la description PDF', () => {
    const byReason = filterTransfers(
      sample,
      { ...DEFAULT_TRANSFER_FILTERS, search: 'airtel' },
      { nowMs: NOW }
    );
    expect(byReason.map((t) => t.id)).toEqual(['yesterday-cdf-in']);

    const byActor = filterTransfers(
      sample,
      { ...DEFAULT_TRANSFER_FILTERS, search: 'kabila' },
      { nowMs: NOW }
    );
    expect(byActor.map((t) => t.id)).toEqual(['last-month-usd']);

    const desc = buildTransfersFilterDescription(
      {
        ...DEFAULT_TRANSFER_FILTERS,
        period: 'today',
        status: 'recu',
        currency: 'USD',
        direction: 'outgoing',
        agencyId: 'ag-1',
        search: 'Gombe',
      },
      { agencyNameResolver: (id) => (id === 'ag-1' ? 'Agence Gombe (GOM)' : id) }
    );
    expect(desc).toContain("Période : Aujourd'hui");
    expect(desc).toContain('Statut : Reçu');
    expect(desc).toContain('Devise : USD');
    expect(desc).toContain('Agence : Agence Gombe (GOM)');
    expect(desc).toContain('Sens : Sortants');
    expect(desc).toContain('« Gombe »');
  });
});
