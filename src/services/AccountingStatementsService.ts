import { db } from '../lib/db';
import type { AppUser } from '../types/auth';
import type { CurrencyCode } from '../types/financialSupervision';
import { getAllLocalAgencies } from './AgencyDatabaseService';
import { roundCurrency } from './FinancialLedgerService';

export interface JournalEntryRow {
  id: string;
  timestamp: number;
  reference: string;
  agencyId: string | null;
  agencyName: string;
  category: string;
  label: string;
  currency: CurrencyCode;
  physicalCashDelta: number;
  virtualCreditDelta: number;
  feeDelta: number;
  fxNetDelta: number;
  adjustmentDelta: number;
  actorName: string;
  source: 'ledger' | 'operation';
}

export interface AgencyCashBalanceRow {
  agencyId: string;
  agencyName: string;
  physicalCashUSD: number;
  physicalCashCDF: number;
  virtualCreditUSD: number;
  virtualCreditCDF: number;
  totalLiquidityUSD: number;
  totalLiquidityCDF: number;
  cashSessionVarianceUSD: number;
  cashSessionVarianceCDF: number;
  openSessionsCount: number;
}

export interface CurrencyIncomeSummary {
  currency: CurrencyCode;
  commissionsAndFees: number;
  fxNetResult: number;
  inventoryAdjustments: number;
  netOperatingIncome: number;
  grossDepositVolume: number;
  grossWithdrawalVolume: number;
  entriesCount: number;
}

export interface ReceivablesAndTransfersSummary {
  outstandingDebtsUSD: number;
  outstandingDebtsCDF: number;
  overdueDebtsCount: number;
  inTransitTransfersUSD: number;
  inTransitTransfersCDF: number;
  inTransitTransfersCount: number;
  completedTransfersCount: number;
}

export interface AccountingStatementReport {
  generatedAt: number;
  startDate: number;
  endDate: number;
  scopedAgencyId: string | null;
  journalEntries: JournalEntryRow[];
  agencyBalances: AgencyCashBalanceRow[];
  incomeByCurrency: Record<CurrencyCode, CurrencyIncomeSummary>;
  receivablesAndTransfers: ReceivablesAndTransfersSummary;
}

function resolveCurrency(raw?: string | null): CurrencyCode {
  return raw === 'CDF' ? 'CDF' : 'USD';
}

export async function buildAccountingStatementReport(params: {
  startDate: number;
  endDate: number;
  agencyId?: string | null;
  user?: AppUser | null;
}): Promise<AccountingStatementReport> {
  const { startDate, endDate, user } = params;
  const isGlobal =
    !user ||
    user.role === 'directeur_general' ||
    user.role === 'administrateur_systeme';
  const effectiveAgencyId = isGlobal
    ? params.agencyId && params.agencyId !== 'all'
      ? params.agencyId
      : null
    : user?.agencyId || params.agencyId || null;

  const [
    ledgerEntries,
    operations,
    stocks,
    cashSessions,
    debts,
    transfers,
    agencies,
  ] = await Promise.all([
    db.financialLedger.toArray(),
    db.operations.toArray(),
    db.agentFundStocks.toArray(),
    db.cashSessions.toArray(),
    db.debts.toArray(),
    db.interAgencyTransfers.toArray(),
    getAllLocalAgencies().catch(() => []),
  ]);

  const agencyNameMap = new Map<string, string>();
  for (const ag of agencies) {
    agencyNameMap.set(ag.id, ag.name);
  }

  const matchesAgency = (recAgencyId?: string | null): boolean =>
    !effectiveAgencyId || recAgencyId === effectiveAgencyId;

  const inWindow = (ts?: number | null): boolean => {
    const val = Number(ts || 0);
    return val >= startDate && val <= endDate;
  };

  // 1. Journal chronologique & Compte de résultat par devise
  const journalEntries: JournalEntryRow[] = [];
  const incomeByCurrency: Record<CurrencyCode, CurrencyIncomeSummary> = {
    USD: {
      currency: 'USD',
      commissionsAndFees: 0,
      fxNetResult: 0,
      inventoryAdjustments: 0,
      netOperatingIncome: 0,
      grossDepositVolume: 0,
      grossWithdrawalVolume: 0,
      entriesCount: 0,
    },
    CDF: {
      currency: 'CDF',
      commissionsAndFees: 0,
      fxNetResult: 0,
      inventoryAdjustments: 0,
      netOperatingIncome: 0,
      grossDepositVolume: 0,
      grossWithdrawalVolume: 0,
      entriesCount: 0,
    },
  };

  const linkedOperationIds = new Set<string>();

  for (const entry of ledgerEntries) {
    if (!matchesAgency(entry.agencyId)) continue;
    if (!inWindow(entry.createdAt)) continue;
    if (entry.syncLifecycle === 'rejetee' || entry.syncLifecycle === 'en_conflit') continue;

    if (entry.linkedTransactionId) {
      linkedOperationIds.add(entry.linkedTransactionId);
    }

    const cur = resolveCurrency(entry.currency);
    const inc = incomeByCurrency[cur];
    inc.commissionsAndFees = roundCurrency(
      inc.commissionsAndFees + (entry.feeDelta || 0) + (entry.commissionAmount || 0),
    );
    inc.fxNetResult = roundCurrency(inc.fxNetResult + (entry.fxNetDelta || 0));
    inc.inventoryAdjustments = roundCurrency(
      inc.inventoryAdjustments + (entry.adjustmentDelta || 0),
    );
    inc.entriesCount += 1;

    if (
      entry.operationCategory === 'depot_client' ||
      entry.operationCategory === 'depot_abonne'
    ) {
      inc.grossDepositVolume = roundCurrency(
        inc.grossDepositVolume + Math.max(0, entry.physicalCashDelta - (entry.feeDelta || 0)),
      );
    } else if (
      entry.operationCategory === 'retrait_client' ||
      entry.operationCategory === 'retrait_abonne'
    ) {
      inc.grossWithdrawalVolume = roundCurrency(
        inc.grossWithdrawalVolume + Math.abs(entry.physicalCashDelta),
      );
    }

    journalEntries.push({
      id: entry.id,
      timestamp: entry.createdAt,
      reference: entry.reference,
      agencyId: entry.agencyId,
      agencyName:
        entry.agencyName ||
        (entry.agencyId ? agencyNameMap.get(entry.agencyId) || entry.agencyId : 'Réseau'),
      category: entry.operationCategory,
      label: entry.reason || entry.operationCategory,
      currency: cur,
      physicalCashDelta: roundCurrency(entry.physicalCashDelta || 0),
      virtualCreditDelta: roundCurrency(entry.virtualCreditDelta || 0),
      feeDelta: roundCurrency((entry.feeDelta || 0) + (entry.commissionAmount || 0)),
      fxNetDelta: roundCurrency(entry.fxNetDelta || 0),
      adjustmentDelta: roundCurrency(entry.adjustmentDelta || 0),
      actorName: entry.authorName || entry.agentName || 'Agent',
      source: 'ledger',
    });
  }

  for (const op of operations) {
    if (!matchesAgency(op.agencyId)) continue;
    const opTs = op.completedAt || op.validatedAt || op.updatedAt || op.createdAt;
    if (!inWindow(opTs)) continue;
    if (op.status !== 'termine' && op.status !== 'valide') continue;
    if (linkedOperationIds.has(op.id)) continue;

    const cur = resolveCurrency(op.currency);
    const inc = incomeByCurrency[cur];
    const commission = roundCurrency(Number(op.commissionAmount || 0));
    inc.commissionsAndFees = roundCurrency(inc.commissionsAndFees + commission);
    inc.entriesCount += 1;

    const amt = roundCurrency(Number(op.amountSent || op.amount || 0));
    const isDeposit = op.serviceCategory === 'depot_physique';
    const isWithdrawal = op.serviceCategory === 'retrait_physique';
    if (isDeposit) {
      inc.grossDepositVolume = roundCurrency(inc.grossDepositVolume + amt);
    } else if (isWithdrawal) {
      inc.grossWithdrawalVolume = roundCurrency(inc.grossWithdrawalVolume + amt);
    }

    journalEntries.push({
      id: `op-${op.id}`,
      timestamp: opTs,
      reference: op.operationNumber || op.id,
      agencyId: op.agencyId || null,
      agencyName:
        op.agencyName ||
        (op.agencyId ? agencyNameMap.get(op.agencyId) || op.agencyId : 'Réseau'),
      category: op.serviceCategory || 'operation',
      label: op.title || op.description || op.operationNumber,
      currency: cur,
      physicalCashDelta: isDeposit ? amt : isWithdrawal ? -amt : 0,
      virtualCreditDelta: isDeposit ? -amt : isWithdrawal ? amt : 0,
      feeDelta: commission,
      fxNetDelta: 0,
      adjustmentDelta: 0,
      actorName: op.executedByName || op.createdByName || 'Agent',
      source: 'operation',
    });
  }

  for (const cur of ['USD', 'CDF'] as const) {
    const inc = incomeByCurrency[cur];
    inc.netOperatingIncome = roundCurrency(
      inc.commissionsAndFees + inc.fxNetResult + inc.inventoryAdjustments,
    );
  }

  journalEntries.sort((a, b) => b.timestamp - a.timestamp);

  // 2. Bilan de liquidités par agence (Cash physique + Crédit virtuel + Écarts sessions)
  const balanceMap = new Map<string, AgencyCashBalanceRow>();
  const ensureAgencyRow = (agencyId: string | null, agencyName?: string | null): AgencyCashBalanceRow => {
    const key = agencyId || 'central';
    const existing = balanceMap.get(key);
    if (existing) return existing;
    const row: AgencyCashBalanceRow = {
      agencyId: key,
      agencyName: agencyName || (agencyId ? agencyNameMap.get(agencyId) || agencyId : 'Direction / Central'),
      physicalCashUSD: 0,
      physicalCashCDF: 0,
      virtualCreditUSD: 0,
      virtualCreditCDF: 0,
      totalLiquidityUSD: 0,
      totalLiquidityCDF: 0,
      cashSessionVarianceUSD: 0,
      cashSessionVarianceCDF: 0,
      openSessionsCount: 0,
    };
    balanceMap.set(key, row);
    return row;
  };

  for (const stock of stocks) {
    if (!matchesAgency(stock.agencyId)) continue;
    const row = ensureAgencyRow(stock.agencyId, stock.agencyName);
    if (stock.currency === 'USD') {
      row.physicalCashUSD = roundCurrency(row.physicalCashUSD + (stock.physicalCashAvailable || 0));
      row.virtualCreditUSD = roundCurrency(row.virtualCreditUSD + (stock.virtualCreditAvailable || 0));
      row.totalLiquidityUSD = roundCurrency(row.physicalCashUSD + row.virtualCreditUSD);
    } else {
      row.physicalCashCDF = roundCurrency(row.physicalCashCDF + (stock.physicalCashAvailable || 0));
      row.virtualCreditCDF = roundCurrency(row.virtualCreditCDF + (stock.virtualCreditAvailable || 0));
      row.totalLiquidityCDF = roundCurrency(row.physicalCashCDF + row.virtualCreditCDF);
    }
  }

  for (const cs of cashSessions) {
    if (!matchesAgency(cs.agencyId)) continue;
    const row = ensureAgencyRow(cs.agencyId, cs.agencyName);
    if (cs.status === 'ouverte') {
      row.openSessionsCount += 1;
    }
    if (inWindow(cs.closedAt || cs.openedAt) && cs.varianceAmount) {
      if (cs.currency === 'USD') {
        row.cashSessionVarianceUSD = roundCurrency(row.cashSessionVarianceUSD + cs.varianceAmount);
      } else {
        row.cashSessionVarianceCDF = roundCurrency(row.cashSessionVarianceCDF + cs.varianceAmount);
      }
    }
  }

  const agencyBalances = Array.from(balanceMap.values()).sort((a, b) =>
    a.agencyName.localeCompare(b.agencyName),
  );

  // 3. Créances & Transferts inter-agences
  let outstandingDebtsUSD = 0;
  let outstandingDebtsCDF = 0;
  let overdueDebtsCount = 0;
  for (const d of debts) {
    if (!matchesAgency(d.agencyId)) continue;
    if (d.status === 'rembourse' || d.remainingAmount <= 0) continue;
    if (d.currency === 'USD') {
      outstandingDebtsUSD = roundCurrency(outstandingDebtsUSD + d.remainingAmount);
    } else {
      outstandingDebtsCDF = roundCurrency(outstandingDebtsCDF + d.remainingAmount);
    }
    if (d.status === 'en_retard' || (d.dueDate && d.dueDate < Date.now())) {
      overdueDebtsCount += 1;
    }
  }

  let inTransitTransfersUSD = 0;
  let inTransitTransfersCDF = 0;
  let inTransitTransfersCount = 0;
  let completedTransfersCount = 0;
  for (const tr of transfers) {
    if (
      effectiveAgencyId &&
      tr.sourceAgencyId !== effectiveAgencyId &&
      tr.targetAgencyId !== effectiveAgencyId
    ) {
      continue;
    }
    if (tr.status === 'en_attente_validation' || tr.status === 'valide') {
      inTransitTransfersCount += 1;
      if (tr.currency === 'USD') {
        inTransitTransfersUSD = roundCurrency(inTransitTransfersUSD + (tr.amount || 0));
      } else {
        inTransitTransfersCDF = roundCurrency(inTransitTransfersCDF + (tr.amount || 0));
      }
    } else if (tr.status === 'recu' && inWindow(tr.receivedAt || tr.updatedAt)) {
      completedTransfersCount += 1;
    }
  }

  return {
    generatedAt: Date.now(),
    startDate,
    endDate,
    scopedAgencyId: effectiveAgencyId,
    journalEntries,
    agencyBalances,
    incomeByCurrency,
    receivablesAndTransfers: {
      outstandingDebtsUSD,
      outstandingDebtsCDF,
      overdueDebtsCount,
      inTransitTransfersUSD,
      inTransitTransfersCDF,
      inTransitTransfersCount,
      completedTransfersCount,
    },
  };
}

export function buildAccountingCsv(statement: AccountingStatementReport): string {
  const escapeCsv = (val: unknown): string => {
    const str = String(val ?? '');
    if (str.includes(';') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'Horodatage',
    'Référence',
    'Agence',
    'Catégorie',
    'Libellé',
    'Devise',
    'Cash Physique (+/-)',
    'Crédit Virtuel (+/-)',
    'Commissions & Frais',
    'Résultat Change FX',
    'Ajustement Inventaire',
    'Acteur',
    'Source',
  ];

  const rows = statement.journalEntries.map((row) => [
    new Date(row.timestamp).toISOString(),
    row.reference,
    row.agencyName,
    row.category,
    row.label,
    row.currency,
    row.physicalCashDelta,
    row.virtualCreditDelta,
    row.feeDelta,
    row.fxNetDelta,
    row.adjustmentDelta,
    row.actorName,
    row.source,
  ]);

  return [headers, ...rows].map((cols) => cols.map(escapeCsv).join(';')).join('\n');
}

export function exportAccountingStatement(
  statement: AccountingStatementReport,
  format: 'csv' | 'json',
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const content =
    format === 'csv'
      ? '\uFEFF' + buildAccountingCsv(statement)
      : JSON.stringify(statement, null, 2);
  const mime = format === 'csv' ? 'text/csv;charset=utf-8;' : 'application/json;charset=utf-8;';
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const dateSlug = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `ets-amani-comptabilite-${dateSlug}.${format}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
