/**
 * Service d'export CSV compatible Excel (UTF-8 avec BOM, séparateur ';')
 * Sécurité : neutralisation des injections de formules Excel (=, +, -, @, TAB, CR).
 * Conformité financière : séparation stricte USD / CDF (aucun cumul inter-devises).
 */

import type { LocalInterAgencyTransfer } from '../lib/db';
import type {
  FinancialTransaction,
  ReplenishmentRequest,
} from '../types/financialSupervision';

const FORMULA_PREFIX_RE = /^[\s]*[=+\-@\t\r]/;

/**
 * Neutralise les formules Excel potentielles et échappe selon la RFC 4180 (séparateur ';').
 */
export function sanitizeCsvCell(value: unknown, delimiter = ';'): string {
  if (value === null || value === undefined) {
    return '';
  }

  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return String(value);
  }
  if (typeof value === 'boolean') {
    return value ? 'Oui' : 'Non';
  }
  text = String(value);

  if (FORMULA_PREFIX_RE.test(text)) {
    text = `'${text}`;
  }

  const mustQuote =
    text.includes(delimiter) ||
    text.includes('"') ||
    text.includes('\n') ||
    text.includes('\r');

  if (mustQuote) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Construit un contenu CSV complet compatible Excel français (BOM UTF-8 + ';').
 */
export function buildSafeCsv(
  headers: string[],
  rows: Array<Array<unknown>>,
  delimiter = ';'
): string {
  const headerLine = headers.map((h) => sanitizeCsvCell(h, delimiter)).join(delimiter);
  const bodyLines = rows.map((row) =>
    row.map((cell) => sanitizeCsvCell(cell, delimiter)).join(delimiter)
  );
  return `\uFEFF${[headerLine, ...bodyLines].join('\r\n')}`;
}

function formatDateTimeFr(timestamp?: number | null): string {
  if (!timestamp || !Number.isFinite(timestamp)) return '';
  try {
    return new Date(timestamp).toLocaleString('fr-FR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function downloadCsvFile(csvContent: string, fileName: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function getFileStamp(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

export interface CsvExportResult {
  fileName: string;
  rowCount: number;
  csvContent: string;
}

/**
 * Exporte la liste des transferts inter-agences filtrés en CSV/Excel (USD et CDF séparés).
 */
export function exportTransfersCsv(
  transfers: LocalInterAgencyTransfer[],
  options?: { agencyLabel?: string; skipDownload?: boolean }
): CsvExportResult {
  const headers = [
    'ID Transfert',
    'Date création',
    'Type',
    'Statut',
    'Agence source',
    'Agence cible',
    'Montant',
    'Devise',
    'Émetteur',
    'Bénéficiaire / Récepteur',
    'Motif / Référence',
    'Synchronisation',
  ];

  let totalUSD = 0;
  let totalCDF = 0;

  const rows = transfers.map((t) => {
    const amount = Number(t.amount) || 0;
    if (t.currency === 'USD') totalUSD += amount;
    else if (t.currency === 'CDF') totalCDF += amount;

    return [
      t.id,
      formatDateTimeFr(t.createdAt),
      t.transferType,
      t.status,
      t.sourceAgencyName || t.sourceAgencyId,
      t.targetAgencyName || t.targetAgencyId,
      amount,
      t.currency,
      t.initiatedByName || '',
      t.receivedByName || '',
      t.reason || t.reference || '',
      t.syncStatus || '',
    ];
  });

  // Lignes de synthèse strictement séparées par devise
  rows.push([]);
  rows.push(['TOTAL USD', '', '', '', '', '', Number(totalUSD.toFixed(2)), 'USD', '', '', '', '']);
  rows.push(['TOTAL CDF', '', '', '', '', '', Number(totalCDF.toFixed(2)), 'CDF', '', '', '', '']);

  const csvContent = buildSafeCsv(headers, rows);
  const slug = (options?.agencyLabel || 'global')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 24);
  const fileName = `ets-amani-transferts-${slug || 'global'}-${getFileStamp()}.csv`;

  if (!options?.skipDownload) {
    downloadCsvFile(csvContent, fileName);
  }
  return { fileName, rowCount: transfers.length, csvContent };
}

/**
 * Exporte la liste des transactions financières d'agent en CSV/Excel (USD et CDF séparés).
 */
export function exportTransactionsCsv(
  transactions: FinancialTransaction[],
  options?: { scopeLabel?: string; skipDownload?: boolean }
): CsvExportResult {
  const headers = [
    'ID Transaction',
    'Référence',
    'Date',
    'Type',
    'Agent',
    'Agence',
    'Client / Bénéficiaire',
    'Montant',
    'Devise',
    'Frais',
    'Service virtuel',
    'Rapprochement',
    'Synchronisation',
  ];

  let totalUSD = 0;
  let totalCDF = 0;

  const rows = transactions.map((tx) => {
    const amount = Number(tx.amount) || 0;
    if (tx.currency === 'USD') totalUSD += amount;
    else if (tx.currency === 'CDF') totalCDF += amount;

    return [
      tx.id,
      tx.reference || '',
      formatDateTimeFr(tx.createdAt),
      tx.transactionType,
      tx.agentName || tx.agentId,
      tx.agencyName || tx.agencyId || '',
      tx.clientName || tx.clientPhone || '',
      amount,
      tx.currency,
      Number(tx.feeAmount) || 0,
      tx.virtualServiceStatus || '',
      tx.reconciliationStatus || '',
      tx.syncLifecycle || '',
    ];
  });

  rows.push([]);
  rows.push(['TOTAL USD', '', '', '', '', '', '', Number(totalUSD.toFixed(2)), 'USD', '', '', '', '']);
  rows.push(['TOTAL CDF', '', '', '', '', '', '', Number(totalCDF.toFixed(2)), 'CDF', '', '', '', '']);

  const csvContent = buildSafeCsv(headers, rows);
  const slug = (options?.scopeLabel || 'agent')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 24);
  const fileName = `ets-amani-transactions-${slug || 'agent'}-${getFileStamp()}.csv`;

  if (!options?.skipDownload) {
    downloadCsvFile(csvContent, fileName);
  }
  return { fileName, rowCount: transactions.length, csvContent };
}

/**
 * Exporte la liste des demandes de réapprovisionnement / commandes DG en CSV/Excel (USD et CDF séparés).
 */
export function exportReplenishmentsCsv(
  requests: ReplenishmentRequest[],
  options?: { scopeLabel?: string; skipDownload?: boolean }
): CsvExportResult {
  const headers = [
    'ID Commande',
    'Référence',
    'Date création',
    'Type',
    'Agent',
    'Agence',
    'Montant demandé',
    'Devise',
    'Statut',
    'Priorité',
    'Validé par',
    'Servi par',
    'Motif',
  ];

  let totalUSD = 0;
  let totalCDF = 0;

  const rows = requests.map((req) => {
    const amount = Number(req.requestedAmount) || 0;
    if (req.currency === 'USD') totalUSD += amount;
    else if (req.currency === 'CDF') totalCDF += amount;

    return [
      req.id,
      req.reference || '',
      formatDateTimeFr(req.createdAt),
      req.requestType || '',
      req.agentName || req.agentId,
      req.agencyName || req.agencyId || '',
      amount,
      req.currency,
      req.status,
      req.urgency || '',
      req.reviewedByName || '',
      req.servedByName || '',
      req.reason || '',
    ];
  });

  rows.push([]);
  rows.push(['TOTAL USD', '', '', '', '', '', Number(totalUSD.toFixed(2)), 'USD', '', '', '', '', '']);
  rows.push(['TOTAL CDF', '', '', '', '', '', Number(totalCDF.toFixed(2)), 'CDF', '', '', '', '', '']);

  const csvContent = buildSafeCsv(headers, rows);
  const slug = (options?.scopeLabel || 'commandes')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 24);
  const fileName = `ets-amani-commandes-${slug || 'commandes'}-${getFileStamp()}.csv`;

  if (!options?.skipDownload) {
    downloadCsvFile(csvContent, fileName);
  }
  return { fileName, rowCount: requests.length, csvContent };
}
