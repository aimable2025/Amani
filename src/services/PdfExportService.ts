import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { OFFICIAL_LOGO_SRC } from '../components/common/OfficialLogo';
import type { LocalInterAgencyTransfer, LocalReport } from '../lib/db';
import type { AppUser } from '../types/auth';
import type { FinancialTransaction, ReplenishmentRequest } from '../types/financialSupervision';
import {
  REPLENISHMENT_STATUS_LABELS,
  REPLENISHMENT_TYPE_LABELS,
} from '../types/financialSupervision';
import type { Operation } from '../types/operation';
import { recordAuditLog } from './AuditService';
import {
  getServiceCategoryLabel,
  getWorkflowStateLabel,
} from './ServiceOperationWorkflowService';

const NAVY: [number, number, number] = [11, 25, 44]; // #0B192C
const GOLD: [number, number, number] = [197, 139, 57]; // #C58B39
const SLATE_900: [number, number, number] = [15, 23, 42];
const SLATE_600: [number, number, number] = [71, 85, 105];
const SLATE_400: [number, number, number] = [148, 163, 184];
const SLATE_100: [number, number, number] = [241, 245, 249];
const BORDER_COLOR: [number, number, number] = [226, 232, 240];

const TRANSFER_TYPE_LABELS: Record<LocalInterAgencyTransfer['transferType'], string> = {
  argent_physique: 'Argent Physique',
  argent_virtuel: 'Argent Virtuel',
  ravitaillement: 'Ravitaillement',
};

const TRANSFER_STATUS_LABELS: Record<LocalInterAgencyTransfer['status'], string> = {
  en_attente_validation: 'En attente validation',
  valide: 'Validé',
  recu: 'Reçu',
  rejete: 'Rejeté',
};

const SYNC_STATUS_LABELS: Record<string, string> = {
  synced: 'Synchronisé',
  pending: 'En attente synchro',
  syncing: 'Synchro en cours',
  local: 'Local',
  error: 'Échec synchro',
};

const MISSION_STATUS_LABELS: Record<Operation['status'], string> = {
  cree: 'Créée',
  envoye: 'Envoyée',
  recu: 'Reçue',
  valide: 'Validée',
  assigne: 'Assignée',
  en_cours: 'En cours',
  termine: 'Terminée',
  rejete: 'Rejetée',
  annule: 'Annulée',
  archive: 'Archivée',
};

export interface TransfersReportSummary {
  totalCount: number;
  pendingCount: number;
  validatedCount: number;
  receivedCount: number;
  rejectedCount: number;
  unsyncedCount: number;
  totalUSD: number;
  totalCDF: number;
  receivedUSD: number;
  receivedCDF: number;
  pendingUSD: number;
  pendingCDF: number;
}

export interface OperationsReportSummary {
  totalCount: number;
  closedCount: number;
  pendingCount: number;
  disputeOrCancelledCount: number;
  totalUSD: number;
  totalCDF: number;
  closedUSD: number;
  closedCDF: number;
}

export interface PdfExportContext {
  user?: AppUser | null;
  agencyLabel?: string;
  filterDescription?: string;
  /** Désactive doc.save() pour les tests automatisés */
  skipDownload?: boolean;
}

let cachedLogoDataUrl: string | null | undefined;

function sanitizeFileSegment(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'document';
}

function getDateStamp(timestamp = Date.now()): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function formatMoney(amount: number, currency: 'USD' | 'CDF'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = safe.toLocaleString('fr-FR', {
    minimumFractionDigits: currency === 'USD' ? 2 : 0,
    maximumFractionDigits: currency === 'USD' ? 2 : 0,
  });
  return currency === 'USD' ? `${formatted} USD` : `${formatted} CDF`;
}

function formatDateTime(ts?: number | null): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function getLastTableY(doc: jsPDF, fallbackY: number): number {
  const maybeDoc = doc as jsPDF & { lastAutoTable?: { finalY?: number } };
  return typeof maybeDoc.lastAutoTable?.finalY === 'number'
    ? maybeDoc.lastAutoTable.finalY
    : fallbackY;
}

async function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

async function loadOfficialLogoDataUrl(): Promise<string | null> {
  if (cachedLogoDataUrl !== undefined) {
    return cachedLogoDataUrl;
  }
  if (typeof window === 'undefined') {
    return null;
  }

  let response: Response | undefined;
  if (typeof fetch !== 'undefined') {
    try {
      const networkRes = await fetch(OFFICIAL_LOGO_SRC);
      if (networkRes.ok) {
        response = networkRes;
      }
    } catch {
      // Hors ligne : repli ci-dessous sur Cache Storage
    }
  }

  if (!response && typeof caches !== 'undefined') {
    try {
      const cachedRes = await caches.match(OFFICIAL_LOGO_SRC);
      if (cachedRes && cachedRes.ok) {
        response = cachedRes;
      }
    } catch {
      // ignore
    }
  }

  if (!response) {
    return null;
  }

  try {
    const blob = await response.blob();
    const dataUrl = await blobToDataUrl(blob);
    cachedLogoDataUrl = dataUrl;
    return dataUrl;
  } catch {
    return null;
  }
}

/**
 * Calcule les totaux d'un rapport de transferts en séparant strictement USD et CDF.
 */
export function computeTransfersReportSummary(
  transfers: LocalInterAgencyTransfer[]
): TransfersReportSummary {
  const summary: TransfersReportSummary = {
    totalCount: transfers.length,
    pendingCount: 0,
    validatedCount: 0,
    receivedCount: 0,
    rejectedCount: 0,
    unsyncedCount: 0,
    totalUSD: 0,
    totalCDF: 0,
    receivedUSD: 0,
    receivedCDF: 0,
    pendingUSD: 0,
    pendingCDF: 0,
  };

  for (const t of transfers) {
    const amount = Number.isFinite(Number(t.amount)) ? Number(t.amount) : 0;
    if (t.currency === 'USD') summary.totalUSD += amount;
    if (t.currency === 'CDF') summary.totalCDF += amount;

    if (t.syncStatus !== 'synced') {
      summary.unsyncedCount++;
    }

    if (t.status === 'en_attente_validation') {
      summary.pendingCount++;
      if (t.currency === 'USD') summary.pendingUSD += amount;
      if (t.currency === 'CDF') summary.pendingCDF += amount;
    } else if (t.status === 'valide') {
      summary.validatedCount++;
      if (t.currency === 'USD') summary.pendingUSD += amount;
      if (t.currency === 'CDF') summary.pendingCDF += amount;
    } else if (t.status === 'recu') {
      summary.receivedCount++;
      if (t.currency === 'USD') summary.receivedUSD += amount;
      if (t.currency === 'CDF') summary.receivedCDF += amount;
    } else if (t.status === 'rejete') {
      summary.rejectedCount++;
    }
  }

  return summary;
}

/**
 * Calcule les totaux d'un rapport d'opérations en séparant strictement USD et CDF.
 */
export function computeOperationsReportSummary(operations: Operation[]): OperationsReportSummary {
  const summary: OperationsReportSummary = {
    totalCount: operations.length,
    closedCount: 0,
    pendingCount: 0,
    disputeOrCancelledCount: 0,
    totalUSD: 0,
    totalCDF: 0,
    closedUSD: 0,
    closedCDF: 0,
  };

  for (const op of operations) {
    const amount = Number.isFinite(Number(op.amountSent ?? op.amount ?? 0))
      ? Number(op.amountSent ?? op.amount ?? 0)
      : 0;
    const currency: 'USD' | 'CDF' = (op.sentCurrency ?? op.currency ?? 'USD') === 'CDF' ? 'CDF' : 'USD';

    if (currency === 'USD') summary.totalUSD += amount;
    else summary.totalCDF += amount;

    const isClosed =
      op.workflowState === 'cloturee' ||
      op.workflowState === 'remise_confirmee' ||
      op.status === 'termine' ||
      op.status === 'archive';
    const isDisputeOrCancelled =
      op.workflowState === 'en_litige' ||
      op.workflowState === 'annulee' ||
      op.status === 'rejete' ||
      op.status === 'annule';

    if (isClosed) {
      summary.closedCount++;
      if (currency === 'USD') summary.closedUSD += amount;
      else summary.closedCDF += amount;
    } else if (isDisputeOrCancelled) {
      summary.disputeOrCancelledCount++;
    } else {
      summary.pendingCount++;
    }
  }

  return summary;
}

export function buildTransfersReportFilename(timestamp = Date.now()): string {
  return `EtsAmani_Rapport_Transferts_${getDateStamp(timestamp)}.pdf`;
}

export function buildSingleTransferFilename(reference: string): string {
  return `EtsAmani_Transfert_${sanitizeFileSegment(reference)}.pdf`;
}

export function buildOperationsReportFilename(timestamp = Date.now()): string {
  return `EtsAmani_Rapport_Operations_${getDateStamp(timestamp)}.pdf`;
}

export function buildSingleOperationFilename(operationNumber: string): string {
  return `EtsAmani_Operation_${sanitizeFileSegment(operationNumber)}.pdf`;
}

function drawOfficialHeader(
  doc: jsPDF,
  logoDataUrl: string | null,
  params: {
    subtitle: string;
    title: string;
    metaLines: string[];
  }
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  // Bandeau institutionnel Ets AMANI
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setFillColor(...GOLD);
  doc.rect(0, 28, pageWidth, 1.5, 'F');

  let textX = margin;
  if (logoDataUrl) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(margin, 5, 18, 18, 2, 2, 'F');
      doc.addImage(logoDataUrl, 'PNG', margin + 1, 6, 16, 16);
      textX = margin + 22;
    } catch {
      textX = margin;
    }
  }

  doc.setTextColor(...GOLD);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text(params.subtitle.toUpperCase(), textX, 11);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(params.title, textX, 19);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`Édité le ${formatDateTime(Date.now())}`, pageWidth - margin, 11, {
    align: 'right',
  });
  if (params.metaLines[0]) {
    doc.text(params.metaLines[0], pageWidth - margin, 16.5, { align: 'right' });
  }
  if (params.metaLines[1]) {
    doc.text(params.metaLines[1], pageWidth - margin, 22, { align: 'right' });
  }

  doc.setTextColor(...SLATE_900);
  return 36;
}

function drawKpiRow(
  doc: jsPDF,
  startY: number,
  cards: Array<{ label: string; value: string; note?: string; accent?: [number, number, number] }>
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  const gap = 4;
  const cardWidth = (pageWidth - margin * 2 - gap * (cards.length - 1)) / cards.length;
  const cardHeight = 18;

  cards.forEach((card, idx) => {
    const x = margin + idx * (cardWidth + gap);
    doc.setFillColor(...SLATE_100);
    doc.setDrawColor(...BORDER_COLOR);
    doc.roundedRect(x, startY, cardWidth, cardHeight, 2, 2, 'FD');

    if (card.accent) {
      doc.setFillColor(...card.accent);
      doc.rect(x, startY + 2, 1.4, cardHeight - 4, 'F');
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...SLATE_600);
    doc.text(card.label.toUpperCase(), x + 4, startY + 5.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...SLATE_900);
    doc.text(card.value, x + 4, startY + 11.5);

    if (card.note) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.2);
      doc.setTextColor(...SLATE_600);
      doc.text(card.note, x + 4, startY + 15.5);
    }
  });

  return startY + cardHeight + 6;
}

function drawSignaturesBlock(
  doc: jsPDF,
  startY: number,
  labels: string[]
): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  const blockHeight = 24;

  let y = startY + 6;
  if (y + blockHeight > pageHeight - 16) {
    doc.addPage();
    y = 20;
  }

  const gap = 8;
  const width = (pageWidth - margin * 2 - gap * (labels.length - 1)) / labels.length;

  labels.forEach((label, idx) => {
    const x = margin + idx * (width + gap);
    doc.setDrawColor(...BORDER_COLOR);
    doc.roundedRect(x, y, width, blockHeight, 2, 2, 'S');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_600);
    doc.text(label, x + 4, y + 6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...SLATE_400);
    doc.text('Nom, date & signature', x + 4, y + blockHeight - 3.5);
  });

  return y + blockHeight;
}

function applyFooters(doc: jsPDF, docLabel: string): void {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(...BORDER_COLOR);
    doc.line(14, pageHeight - 11, pageWidth - 14, pageHeight - 11);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...SLATE_400);
    doc.text(`Ets AMANI — Document officiel d'archivage · ${docLabel}`, 14, pageHeight - 6.5);
    doc.text(`Page ${i} / ${pageCount}`, pageWidth - 14, pageHeight - 6.5, { align: 'right' });
  }
}

async function logPdfAudit(
  action: string,
  details: string,
  user?: AppUser | null,
  metadata?: Record<string, unknown>
): Promise<void> {
  if (!user) return;
  try {
    await recordAuditLog({
      action,
      category: 'operations',
      severity: 'info',
      details,
      actorName: user.displayName || 'Utilisateur',
      actorRole: user.role,
      actorUid: user.uid,
      agencyId: user.agencyId || undefined,
      metadata,
    });
  } catch {
    // Ne jamais bloquer le téléchargement PDF si l'audit local échoue
  }
}

/**
 * Exporte le rapport récapitulatif des transferts inter-agences en PDF (A4 paysage).
 */
export async function exportTransfersReportPdf(
  transfers: LocalInterAgencyTransfer[],
  context: PdfExportContext = {}
): Promise<{ filename: string; summary: TransfersReportSummary }> {
  const summary = computeTransfersReportSummary(transfers);
  const logoDataUrl = await loadOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const filename = buildTransfersReportFilename();

  const metaLines = [
    context.user?.displayName ? `Édité par : ${context.user.displayName}` : '',
    context.agencyLabel || 'Toutes les agences autorisées',
    context.filterDescription || '',
  ].filter(Boolean);

  let y = drawOfficialHeader(doc, logoDataUrl, {
    subtitle: 'Ets AMANI · Trésorerie & Flux Inter-Agences',
    title: 'Rapport des Transferts Inter-Agences',
    metaLines,
  });

  y = drawKpiRow(doc, y, [
    {
      label: 'Transferts listés',
      value: `${summary.totalCount}`,
      note: `${summary.receivedCount} reçu(s) · ${summary.pendingCount + summary.validatedCount} en cours · ${summary.rejectedCount} rejeté(s)`,
      accent: NAVY,
    },
    {
      label: 'Total USD (séparé)',
      value: formatMoney(summary.totalUSD, 'USD'),
      note: `Reçu : ${formatMoney(summary.receivedUSD, 'USD')}`,
      accent: [5, 150, 105],
    },
    {
      label: 'Total CDF (séparé)',
      value: formatMoney(summary.totalCDF, 'CDF'),
      note: `Reçu : ${formatMoney(summary.receivedCDF, 'CDF')}`,
      accent: [37, 99, 235],
    },
    {
      label: 'Synchronisation',
      value: summary.unsyncedCount === 0 ? 'À jour' : `${summary.unsyncedCount} en attente`,
      note: summary.unsyncedCount === 0 ? 'Tous transmis au serveur' : 'Enregistrés localement',
      accent: summary.unsyncedCount > 0 ? GOLD : [5, 150, 105],
    },
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14, bottom: 16 },
    head: [
      [
        'Référence',
        'Date',
        'Type',
        'Agence Source → Cible',
        'Montant & Devise',
        'Canal / Motif',
        'Statut',
        'Synchro',
        'Acteurs',
      ],
    ],
    body: transfers.map((t) => [
      t.reference,
      formatDateTime(t.createdAt),
      TRANSFER_TYPE_LABELS[t.transferType] || t.transferType,
      `${t.sourceAgencyName}\n→ ${t.targetAgencyName}`,
      formatMoney(t.amount, t.currency),
      `${t.operatorOrChannel || '—'}\n${t.reason || ''}`.trim(),
      TRANSFER_STATUS_LABELS[t.status] || t.status,
      SYNC_STATUS_LABELS[t.syncStatus] || t.syncStatus,
      [
        `Init: ${t.initiatedByName}`,
        t.validatedByName ? `Val: ${t.validatedByName}` : null,
        t.receivedByName ? `Reçu: ${t.receivedByName}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
    ]),
    styles: {
      fontSize: 7,
      cellPadding: 2.2,
      textColor: SLATE_900,
      lineColor: BORDER_COLOR,
      lineWidth: 0.1,
      overflow: 'linebreak',
      valign: 'top',
    },
    headStyles: {
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 28, fontStyle: 'bold' },
      1: { cellWidth: 25 },
      2: { cellWidth: 23 },
      3: { cellWidth: 46 },
      4: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
      5: { cellWidth: 44 },
      6: { cellWidth: 23 },
      7: { cellWidth: 20 },
      8: { cellWidth: 'auto' },
    },
  });

  const endY = getLastTableY(doc, y);
  drawSignaturesBlock(doc, endY, [
    'Établi par (Agent / Trésorerie)',
    'Vérifié par (Administration Agence)',
    'Approuvé par (Direction Générale)',
  ]);
  applyFooters(doc, filename);

  if (!context.skipDownload) {
    doc.save(filename);
  }

  await logPdfAudit(
    'Export PDF Rapport Transferts',
    `Export PDF de ${transfers.length} transfert(s) (${formatMoney(summary.totalUSD, 'USD')} · ${formatMoney(summary.totalCDF, 'CDF')}).`,
    context.user,
    { filename, count: transfers.length, totalUSD: summary.totalUSD, totalCDF: summary.totalCDF }
  );

  return { filename, summary };
}

/**
 * Exporte la fiche officielle individuelle d'un transfert inter-agences en PDF (A4 portrait).
 */
export async function exportSingleTransferPdf(
  transfer: LocalInterAgencyTransfer,
  context: PdfExportContext = {}
): Promise<{ filename: string }> {
  const logoDataUrl = await loadOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const filename = buildSingleTransferFilename(transfer.reference);

  let y = drawOfficialHeader(doc, logoDataUrl, {
    subtitle: 'Ets AMANI · Fiche Officielle de Transfert',
    title: transfer.reference,
    metaLines: [
      `Statut : ${TRANSFER_STATUS_LABELS[transfer.status] || transfer.status}`,
      `Synchro : ${SYNC_STATUS_LABELS[transfer.syncStatus] || transfer.syncStatus}`,
    ],
  });

  y = drawKpiRow(doc, y, [
    {
      label: 'Montant transféré',
      value: formatMoney(transfer.amount, transfer.currency),
      note: TRANSFER_TYPE_LABELS[transfer.transferType] || transfer.transferType,
      accent: transfer.currency === 'USD' ? [5, 150, 105] : [37, 99, 235],
    },
    {
      label: 'Agence émettrice',
      value: transfer.sourceAgencyName,
      note: `Code/ID : ${transfer.sourceAgencyId}`,
      accent: NAVY,
    },
    {
      label: 'Agence bénéficiaire',
      value: transfer.targetAgencyName,
      note: `Code/ID : ${transfer.targetAgencyId}`,
      accent: GOLD,
    },
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14 },
    head: [['Détails du transfert', 'Information enregistrée']],
    body: [
      ['Référence officielle', transfer.reference],
      ['Nature du transfert', TRANSFER_TYPE_LABELS[transfer.transferType] || transfer.transferType],
      ['Canal / Opérateur', transfer.operatorOrChannel || 'Convoyage interne'],
      ['Montant & Devise', formatMoney(transfer.amount, transfer.currency)],
      ['Motif justificatif', transfer.reason || '—'],
      ['Date d’initiation', formatDateTime(transfer.createdAt)],
      ['Dernière mise à jour', formatDateTime(transfer.updatedAt)],
      ['État de synchronisation', SYNC_STATUS_LABELS[transfer.syncStatus] || transfer.syncStatus],
      ...(transfer.syncError ? [['Erreur synchro signalée', transfer.syncError]] : []),
      ...(transfer.rejectionReason ? [['Motif de rejet', transfer.rejectionReason]] : []),
    ],
    styles: {
      fontSize: 9,
      cellPadding: 3,
      lineColor: BORDER_COLOR,
      lineWidth: 0.1,
      textColor: SLATE_900,
    },
    headStyles: {
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: 'bold', fillColor: [248, 250, 252] },
      1: { cellWidth: 'auto' },
    },
  });

  y = getLastTableY(doc, y) + 6;
  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14 },
    head: [['Étape de contrôle', 'Intervenant', 'Date & Heure']],
    body: [
      ['Initiation', `${transfer.initiatedByName} (${transfer.initiatedByRole})`, formatDateTime(transfer.createdAt)],
      [
        'Validation (Direction)',
        transfer.validatedByName || 'En attente',
        formatDateTime(transfer.validatedAt),
      ],
      [
        'Confirmation de réception',
        transfer.receivedByName || 'En attente',
        formatDateTime(transfer.receivedAt),
      ],
    ],
    styles: {
      fontSize: 8.5,
      cellPadding: 3,
      lineColor: BORDER_COLOR,
      lineWidth: 0.1,
      textColor: SLATE_900,
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
  });

  drawSignaturesBlock(doc, getLastTableY(doc, y), [
    'Initiateur',
    'Direction Générale',
    'Réceptionnaire',
  ]);
  applyFooters(doc, filename);

  if (!context.skipDownload) {
    doc.save(filename);
  }

  await logPdfAudit(
    'Export PDF Fiche Transfert',
    `Export PDF de la fiche de transfert ${transfer.reference} (${formatMoney(transfer.amount, transfer.currency)}).`,
    context.user,
    { filename, transferId: transfer.id, reference: transfer.reference }
  );

  return { filename };
}

/**
 * Exporte le rapport récapitulatif des opérations en PDF (A4 paysage).
 */
export async function exportOperationsReportPdf(
  operations: Operation[],
  context: PdfExportContext = {}
): Promise<{ filename: string; summary: OperationsReportSummary }> {
  const summary = computeOperationsReportSummary(operations);
  const logoDataUrl = await loadOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const filename = buildOperationsReportFilename();

  const metaLines = [
    context.user?.displayName ? `Édité par : ${context.user.displayName}` : '',
    context.filterDescription || context.agencyLabel || 'Périmètre autorisé',
  ].filter(Boolean);

  let y = drawOfficialHeader(doc, logoDataUrl, {
    subtitle: 'Ets AMANI · Journal & Archivage des Opérations',
    title: 'Rapport des Opérations',
    metaLines,
  });

  y = drawKpiRow(doc, y, [
    {
      label: 'Opérations listées',
      value: `${summary.totalCount}`,
      note: `${summary.closedCount} clôturée(s) · ${summary.pendingCount} en cours · ${summary.disputeOrCancelledCount} litige/annulée(s)`,
      accent: NAVY,
    },
    {
      label: 'Volume USD (séparé)',
      value: formatMoney(summary.totalUSD, 'USD'),
      note: `Clôturé : ${formatMoney(summary.closedUSD, 'USD')}`,
      accent: [5, 150, 105],
    },
    {
      label: 'Volume CDF (séparé)',
      value: formatMoney(summary.totalCDF, 'CDF'),
      note: `Clôturé : ${formatMoney(summary.closedCDF, 'CDF')}`,
      accent: [37, 99, 235],
    },
    {
      label: 'Note de devise',
      value: 'USD / CDF distincts',
      note: 'Aucun cumul inter-devises sans taux',
      accent: GOLD,
    },
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14, bottom: 16 },
    head: [
      [
        'N° Opération',
        'Date',
        'Catégorie',
        'Intitulé / Détail',
        'Agence',
        'Montant',
        'Statut',
        'Intervenants',
        'Bordereau',
      ],
    ],
    body: operations.map((op) => {
      const amount = Number(op.amountSent ?? op.amount ?? 0);
      const currency: 'USD' | 'CDF' =
        (op.sentCurrency ?? op.currency ?? 'USD') === 'CDF' ? 'CDF' : 'USD';
      const statusLabel = op.workflowState
        ? getWorkflowStateLabel(op.workflowState)
        : MISSION_STATUS_LABELS[op.status] || op.status;
      const actors = [
        `Dem: ${op.requestedByName || op.createdByName}`,
        op.executedByName ? `Exéc: ${op.executedByName}` : null,
        op.validatedByName ? `Val: ${op.validatedByName}` : null,
      ]
        .filter(Boolean)
        .join('\n');

      return [
        op.operationNumber,
        formatDateTime(op.createdAt),
        getServiceCategoryLabel(op.serviceCategory),
        op.title,
        op.agencyName || '—',
        formatMoney(amount, currency),
        statusLabel,
        actors,
        op.bordereauNumber || '—',
      ];
    }),
    styles: {
      fontSize: 7,
      cellPadding: 2.2,
      textColor: SLATE_900,
      lineColor: BORDER_COLOR,
      lineWidth: 0.1,
      overflow: 'linebreak',
      valign: 'top',
    },
    headStyles: {
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 27, fontStyle: 'bold' },
      1: { cellWidth: 24 },
      2: { cellWidth: 25 },
      3: { cellWidth: 50 },
      4: { cellWidth: 32 },
      5: { cellWidth: 27, halign: 'right', fontStyle: 'bold' },
      6: { cellWidth: 24 },
      7: { cellWidth: 'auto' },
      8: { cellWidth: 22 },
    },
  });

  drawSignaturesBlock(doc, getLastTableY(doc, y), [
    'Établi par',
    'Contrôle Interne / Supervision',
    'Direction Générale',
  ]);
  applyFooters(doc, filename);

  if (!context.skipDownload) {
    doc.save(filename);
  }

  await logPdfAudit(
    'Export PDF Rapport Opérations',
    `Export PDF de ${operations.length} opération(s) (${formatMoney(summary.totalUSD, 'USD')} · ${formatMoney(summary.totalCDF, 'CDF')}).`,
    context.user,
    { filename, count: operations.length, totalUSD: summary.totalUSD, totalCDF: summary.totalCDF }
  );

  return { filename, summary };
}

/**
 * Exporte la fiche officielle individuelle d'une opération en PDF (A4 portrait).
 */
export async function exportSingleOperationPdf(
  operation: Operation,
  context: PdfExportContext = {}
): Promise<{ filename: string }> {
  const logoDataUrl = await loadOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const filename = buildSingleOperationFilename(operation.operationNumber);

  const amountSent = Number(operation.amountSent ?? operation.amount ?? 0);
  const sentCurrency: 'USD' | 'CDF' =
    (operation.sentCurrency ?? operation.currency ?? 'USD') === 'CDF' ? 'CDF' : 'USD';
  const statusLabel = operation.workflowState
    ? getWorkflowStateLabel(operation.workflowState)
    : MISSION_STATUS_LABELS[operation.status] || operation.status;

  let y = drawOfficialHeader(doc, logoDataUrl, {
    subtitle: 'Ets AMANI · Fiche Officielle d’Opération',
    title: operation.operationNumber,
    metaLines: [
      `Catégorie : ${getServiceCategoryLabel(operation.serviceCategory)}`,
      `Statut : ${statusLabel}`,
    ],
  });

  const kpiCards: Array<{
    label: string;
    value: string;
    note?: string;
    accent?: [number, number, number];
  }> = [
    {
      label: 'Montant principal',
      value: formatMoney(amountSent, sentCurrency),
      note: operation.bordereauNumber ? `Bordereau : ${operation.bordereauNumber}` : 'Hors bordereau',
      accent: sentCurrency === 'USD' ? [5, 150, 105] : [37, 99, 235],
    },
    {
      label: 'Agence',
      value: operation.agencyName || '—',
      note: formatDateTime(operation.createdAt),
      accent: NAVY,
    },
  ];

  if (typeof operation.amountReceived === 'number' && operation.amountReceived > 0) {
    const recCurrency: 'USD' | 'CDF' = operation.receivedCurrency === 'CDF' ? 'CDF' : 'USD';
    kpiCards.push({
      label: 'Montant reçu',
      value: formatMoney(operation.amountReceived, recCurrency),
      note: operation.exchangeRate ? `Taux : ${operation.exchangeRate}` : undefined,
      accent: GOLD,
    });
  }

  y = drawKpiRow(doc, y, kpiCards);

  const detailRows: Array<[string, string]> = [
    ['N° d’opération', operation.operationNumber],
    ['Intitulé', operation.title || '—'],
    ['Description', operation.description || '—'],
    ['Catégorie métier', getServiceCategoryLabel(operation.serviceCategory)],
    ['Statut actuel', statusLabel],
    ['Montant envoyé / principal', formatMoney(amountSent, sentCurrency)],
    ...(operation.operatorName ? [['Opérateur / Réseau', operation.operatorName] as [string, string]] : []),
    ...(operation.accountNumber ? [['Numéro / Compte source', operation.accountNumber] as [string, string]] : []),
    ...(operation.targetOperatorName
      ? [['Opérateur destination', operation.targetOperatorName] as [string, string]]
      : []),
    ...(operation.targetAccountNumber
      ? [['Numéro / Compte destination', operation.targetAccountNumber] as [string, string]]
      : []),
    ...(typeof operation.commissionAmount === 'number' && operation.commissionAmount > 0
      ? [
          [
            'Commission',
            `${formatMoney(operation.commissionAmount, operation.commissionCurrency === 'CDF' ? 'CDF' : 'USD')}${
              typeof operation.commissionRate === 'number' ? ` (${operation.commissionRate} %)` : ''
            }`,
          ] as [string, string],
        ]
      : []),
    ...(operation.externalOperatorRef
      ? [['Référence opérateur externe', operation.externalOperatorRef] as [string, string]]
      : []),
    ...(operation.beneficiaryName
      ? [
          [
            'Bénéficiaire',
            `${operation.beneficiaryName}${operation.beneficiaryPhone ? ` (${operation.beneficiaryPhone})` : ''}`,
          ] as [string, string],
        ]
      : []),
  ];

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14 },
    head: [['Rubrique', 'Valeur enregistrée']],
    body: detailRows,
    styles: {
      fontSize: 8.5,
      cellPadding: 2.8,
      lineColor: BORDER_COLOR,
      lineWidth: 0.1,
      textColor: SLATE_900,
    },
    headStyles: {
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: 'bold', fillColor: [248, 250, 252] },
      1: { cellWidth: 'auto' },
    },
  });

  y = getLastTableY(doc, y) + 6;
  const actorRows: Array<[string, string, string]> = [
    [
      'Demandeur / Initiateur',
      operation.requestedByName || operation.createdByName || '—',
      formatDateTime(operation.createdAt),
    ],
    ['Réceptionnaire', operation.receivedByName || '—', formatDateTime(operation.receivedAt)],
    ['Comptage', operation.countedByName || '—', formatDateTime(operation.countedAt)],
    ['Exécution', operation.executedByName || '—', formatDateTime(operation.executedAt)],
    ['Remise de fonds', operation.handedOverByName || '—', formatDateTime(operation.handedOverAt)],
    ['Validation', operation.validatedByName || '—', formatDateTime(operation.validatedAt)],
  ];

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14 },
    head: [['Rôle / Étape', 'Agent responsable', 'Horodatage']],
    body: actorRows,
    styles: {
      fontSize: 8.2,
      cellPadding: 2.6,
      lineColor: BORDER_COLOR,
      lineWidth: 0.1,
      textColor: SLATE_900,
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
  });

  if (operation.stepHistory && operation.stepHistory.length > 0) {
    y = getLastTableY(doc, y) + 6;
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Date & Heure', 'Étape', 'Acteur', 'Note']],
      body: operation.stepHistory.map((ev) => [
        formatDateTime(ev.timestamp),
        ev.label,
        ev.actorName,
        ev.notes || '—',
      ]),
      styles: {
        fontSize: 7.5,
        cellPadding: 2.2,
        lineColor: BORDER_COLOR,
        lineWidth: 0.1,
        textColor: SLATE_900,
      },
      headStyles: {
        fillColor: [51, 65, 85],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
      },
    });
  }

  drawSignaturesBlock(doc, getLastTableY(doc, y), [
    'Initiateur / Guichet',
    'Exécutant / Caisse',
    'Contrôle / Direction',
  ]);
  applyFooters(doc, filename);

  if (!context.skipDownload) {
    doc.save(filename);
  }

  await logPdfAudit(
    'Export PDF Fiche Opération',
    `Export PDF de la fiche d’opération ${operation.operationNumber} (${formatMoney(amountSent, sentCurrency)}).`,
    context.user,
    { filename, operationId: operation.id, operationNumber: operation.operationNumber }
  );

  return { filename };
}

// ============================================================================
// TRANSACTIONS (DÉPÔTS, RETRAITS, VIRTUELS)
// ============================================================================

const FINANCIAL_TX_TYPE_LABELS: Record<string, string> = {
  depot_client: 'Dépôt client',
  depot_abonne: 'Dépôt abonné',
  retrait_client: 'Retrait client',
  retrait_abonne: 'Retrait abonné',
  transaction_virtuelle: 'Virtuel',
  change_devise: 'Change devises',
};

const OPERATOR_LABELS: Record<string, string> = {
  vodacom: 'Vodacom M-Pesa',
  airtel: 'Airtel Money',
  orange: 'Orange Money',
  africell: 'Afrimoney',
  caisse_interne: 'Caisse interne',
};

const REPORT_STATUS_LABELS: Record<LocalReport['status'], string> = {
  brouillon: 'Brouillon',
  soumis: 'Soumis',
  recu: 'Reçu',
  en_examen: 'En examen',
  traite: 'Traité',
  valide: 'Validé',
  retourne: 'Retourné',
  rejete: 'Rejeté',
  archive: 'Archivé',
};

const REPORT_PERIOD_LABELS: Record<LocalReport['period'], string> = {
  aujourd_hui: "Aujourd'hui",
  '7_jours': '7 derniers jours',
  '30_jours': '30 derniers jours',
  personnalise: 'Période personnalisée',
};

export interface TransactionsReportSummary {
  totalCount: number;
  depotsCount: number;
  depotsUSD: number;
  depotsCDF: number;
  retraitsCount: number;
  retraitsUSD: number;
  retraitsCDF: number;
  virtuelsRecusCount: number;
  virtuelsRecusUSD: number;
  virtuelsRecusCDF: number;
  virtuelsServisCount: number;
  virtuelsServisUSD: number;
  virtuelsServisCDF: number;
}

export interface ReplenishmentsReportSummary {
  totalCount: number;
  pendingCount: number;
  approvedCount: number;
  servedCount: number;
  rejectedOrCancelledCount: number;
  requestedUSD: number;
  requestedCDF: number;
  servedUSD: number;
  servedCDF: number;
}

export interface BilletagePdfInput {
  id?: string;
  reference?: string | null;
  currency: 'USD' | 'CDF';
  type: 'personal' | 'business';
  status?: string;
  agencyName?: string | null;
  lines: Array<{
    denomination: number;
    quantity: number;
    subtotal: number;
  }>;
  calculatedTotal: number;
  declaredAmount?: number | null;
  discrepancy?: number | null;
  createdAt?: number;
}

/**
 * Calcule la synthèse des transactions agent en séparant strictement USD et CDF
 * et en distinguant virtuels reçus vs virtuels servis.
 */
export function computeTransactionsReportSummary(
  transactions: FinancialTransaction[]
): TransactionsReportSummary {
  const s: TransactionsReportSummary = {
    totalCount: transactions.length,
    depotsCount: 0,
    depotsUSD: 0,
    depotsCDF: 0,
    retraitsCount: 0,
    retraitsUSD: 0,
    retraitsCDF: 0,
    virtuelsRecusCount: 0,
    virtuelsRecusUSD: 0,
    virtuelsRecusCDF: 0,
    virtuelsServisCount: 0,
    virtuelsServisUSD: 0,
    virtuelsServisCDF: 0,
  };

  for (const tx of transactions) {
    const amount = Number.isFinite(Number(tx.amount)) ? Number(tx.amount) : 0;
    const isUsd = tx.currency === 'USD';
    if (tx.transactionType === 'depot_client' || tx.transactionType === 'depot_abonne') {
      s.depotsCount++;
      if (isUsd) s.depotsUSD += amount;
      else s.depotsCDF += amount;
    } else if (
      tx.transactionType === 'retrait_client' ||
      tx.transactionType === 'retrait_abonne'
    ) {
      s.retraitsCount++;
      if (isUsd) s.retraitsUSD += amount;
      else s.retraitsCDF += amount;
    } else if (tx.transactionType === 'transaction_virtuelle') {
      if (tx.virtualServiceStatus === 'servi') {
        s.virtuelsServisCount++;
        if (isUsd) s.virtuelsServisUSD += amount;
        else s.virtuelsServisCDF += amount;
      } else {
        s.virtuelsRecusCount++;
        if (isUsd) s.virtuelsRecusUSD += amount;
        else s.virtuelsRecusCDF += amount;
      }
    }
  }

  return s;
}

export function buildTransactionsReportFilename(timestamp = Date.now()): string {
  return `Ets_AMANI_Transactions_${getDateStamp(timestamp)}.pdf`;
}

/**
 * Exporte le journal PDF officiel des transactions (dépôts, retraits, virtuels) en A4 paysage.
 */
export async function exportTransactionsReportPdf(
  transactions: FinancialTransaction[],
  context: PdfExportContext = {}
): Promise<{ filename: string; summary: TransactionsReportSummary }> {
  const summary = computeTransactionsReportSummary(transactions);
  const logoDataUrl = await loadOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const filename = buildTransactionsReportFilename();

  const metaLines = [
    context.user?.displayName ? `Édité par : ${context.user.displayName}` : '',
    context.agencyLabel || 'Périmètre autorisé',
    context.filterDescription || '',
  ].filter(Boolean);

  let y = drawOfficialHeader(doc, logoDataUrl, {
    subtitle: 'Ets AMANI · Journal des Transactions Agent',
    title: 'Rapport des Transactions (Dépôts / Retraits / Virtuels)',
    metaLines,
  });

  y = drawKpiRow(doc, y, [
    {
      label: `Dépôts (${summary.depotsCount})`,
      value: formatMoney(summary.depotsUSD, 'USD'),
      note: formatMoney(summary.depotsCDF, 'CDF'),
      accent: [5, 150, 105],
    },
    {
      label: `Retraits (${summary.retraitsCount})`,
      value: formatMoney(summary.retraitsUSD, 'USD'),
      note: formatMoney(summary.retraitsCDF, 'CDF'),
      accent: [225, 29, 72],
    },
    {
      label: `Virtuels reçus (${summary.virtuelsRecusCount})`,
      value: formatMoney(summary.virtuelsRecusUSD, 'USD'),
      note: formatMoney(summary.virtuelsRecusCDF, 'CDF'),
      accent: [217, 119, 6],
    },
    {
      label: `Virtuels servis (${summary.virtuelsServisCount})`,
      value: formatMoney(summary.virtuelsServisUSD, 'USD'),
      note: formatMoney(summary.virtuelsServisCDF, 'CDF'),
      accent: [37, 99, 235],
    },
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14, bottom: 16 },
    head: [
      [
        'Référence',
        'Date & Heure',
        'Type',
        'Opérateur',
        'Expéditeur / Client',
        'Bénéficiaire',
        'Montant',
        'Statut virtuel',
        'Agent / Agence',
      ],
    ],
    body: transactions.map((tx) => {
      const currency: 'USD' | 'CDF' = tx.currency === 'CDF' ? 'CDF' : 'USD';
      const virtualStatus =
        tx.transactionType === 'transaction_virtuelle'
          ? tx.virtualServiceStatus === 'servi'
            ? `Servi${tx.servedAt ? ` (${formatDateTime(tx.servedAt)})` : ''}`
            : 'Reçu / En attente'
          : '—';
      return [
        tx.reference,
        formatDateTime(tx.deviceTimestamp || tx.createdAt),
        FINANCIAL_TX_TYPE_LABELS[tx.transactionType] || tx.transactionType,
        OPERATOR_LABELS[tx.operator] || tx.operator,
        tx.senderPhone || tx.clientPhone || tx.clientName || '—',
        tx.beneficiaryPhone || '—',
        formatMoney(Number(tx.amount) || 0, currency),
        virtualStatus,
        `${tx.agentName || '—'}\n${tx.agencyName || ''}`.trim(),
      ];
    }),
    styles: {
      fontSize: 7,
      cellPadding: 2.2,
      textColor: SLATE_900,
      lineColor: BORDER_COLOR,
      lineWidth: 0.1,
      overflow: 'linebreak',
      valign: 'top',
    },
    headStyles: {
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      6: { halign: 'right', fontStyle: 'bold' },
    },
  });

  drawSignaturesBlock(doc, getLastTableY(doc, y), [
    'Agent / Guichet',
    'Contrôle Interne',
    'Direction Générale',
  ]);
  applyFooters(doc, filename);

  if (!context.skipDownload) {
    doc.save(filename);
  }

  await logPdfAudit(
    'Export PDF Rapport Transactions',
    `Export PDF de ${transactions.length} transaction(s) (Dépôts: ${summary.depotsCount}, Retraits: ${summary.retraitsCount}, Virtuels reçus: ${summary.virtuelsRecusCount}, Virtuels servis: ${summary.virtuelsServisCount}).`,
    context.user,
    { filename, count: transactions.length }
  );

  return { filename, summary };
}

// ============================================================================
// COMMANDES DE RAVITAILLEMENT (AGENT -> DIRECTION GÉNÉRALE)
// ============================================================================

export function computeReplenishmentsReportSummary(
  requests: ReplenishmentRequest[]
): ReplenishmentsReportSummary {
  const s: ReplenishmentsReportSummary = {
    totalCount: requests.length,
    pendingCount: 0,
    approvedCount: 0,
    servedCount: 0,
    rejectedOrCancelledCount: 0,
    requestedUSD: 0,
    requestedCDF: 0,
    servedUSD: 0,
    servedCDF: 0,
  };

  for (const r of requests) {
    const reqAmt = Number.isFinite(Number(r.requestedAmount)) ? Number(r.requestedAmount) : 0;
    const isUsd = r.currency === 'USD';
    if (isUsd) s.requestedUSD += reqAmt;
    else s.requestedCDF += reqAmt;

    if (r.status === 'servie') {
      s.servedCount++;
      const servedAmt =
        typeof r.approvedAmount === 'number' && Number.isFinite(r.approvedAmount)
          ? r.approvedAmount
          : reqAmt;
      if (isUsd) s.servedUSD += servedAmt;
      else s.servedCDF += servedAmt;
    } else if (r.status === 'approuvee') {
      s.approvedCount++;
    } else if (r.status === 'rejetee' || r.status === 'annulee') {
      s.rejectedOrCancelledCount++;
    } else {
      s.pendingCount++;
    }
  }

  return s;
}

export function buildReplenishmentsReportFilename(timestamp = Date.now()): string {
  return `Ets_AMANI_Commandes_Ravitaillement_${getDateStamp(timestamp)}.pdf`;
}

export function buildSingleReplenishmentFilename(reference: string): string {
  return `Ets_AMANI_Commande_${sanitizeFileSegment(reference)}.pdf`;
}

/**
 * Exporte le rapport PDF des commandes de ravitaillement en A4 paysage.
 */
export async function exportReplenishmentsReportPdf(
  requests: ReplenishmentRequest[],
  context: PdfExportContext = {}
): Promise<{ filename: string; summary: ReplenishmentsReportSummary }> {
  const summary = computeReplenishmentsReportSummary(requests);
  const logoDataUrl = await loadOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const filename = buildReplenishmentsReportFilename();

  const metaLines = [
    context.user?.displayName ? `Édité par : ${context.user.displayName}` : '',
    context.agencyLabel || 'Périmètre autorisé',
    context.filterDescription || '',
  ].filter(Boolean);

  let y = drawOfficialHeader(doc, logoDataUrl, {
    subtitle: 'Ets AMANI · Demandes de Ravitaillement (Direction Générale)',
    title: 'Rapport des Commandes de Ravitaillement',
    metaLines,
  });

  y = drawKpiRow(doc, y, [
    {
      label: 'Commandes listées',
      value: `${summary.totalCount}`,
      note: `${summary.servedCount} servie(s) · ${summary.approvedCount} approuvée(s) · ${summary.pendingCount} en attente`,
      accent: NAVY,
    },
    {
      label: 'Demandé USD (séparé)',
      value: formatMoney(summary.requestedUSD, 'USD'),
      note: `Servi : ${formatMoney(summary.servedUSD, 'USD')}`,
      accent: [5, 150, 105],
    },
    {
      label: 'Demandé CDF (séparé)',
      value: formatMoney(summary.requestedCDF, 'CDF'),
      note: `Servi : ${formatMoney(summary.servedCDF, 'CDF')}`,
      accent: [37, 99, 235],
    },
    {
      label: 'Rejetées / Annulées',
      value: `${summary.rejectedOrCancelledCount}`,
      note: 'USD et CDF strictement séparés',
      accent: GOLD,
    },
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14, bottom: 16 },
    head: [
      [
        'Référence',
        'Date',
        'Type',
        'Opérateur',
        'Urgence',
        'Montant demandé',
        'Détail (Cash / Virtuel)',
        'Statut',
        'Agent / Agence',
        'Motif',
      ],
    ],
    body: requests.map((r) => {
      const currency: 'USD' | 'CDF' = r.currency === 'CDF' ? 'CDF' : 'USD';
      const splitParts =
        r.requestType === 'mixte'
          ? `Cash: ${formatMoney(Number(r.cashAmountPart) || 0, currency)}\nVirtuel: ${formatMoney(Number(r.virtualAmountPart) || 0, currency)}`
          : '—';
      return [
        r.reference,
        formatDateTime(r.createdAt),
        REPLENISHMENT_TYPE_LABELS[r.requestType] || r.requestType,
        r.operator ? OPERATOR_LABELS[r.operator] || r.operator : '—',
        r.urgency.toUpperCase(),
        formatMoney(Number(r.requestedAmount) || 0, currency),
        splitParts,
        REPLENISHMENT_STATUS_LABELS[r.status] || r.status,
        `${r.agentName || '—'}\n${r.agencyName || ''}`.trim(),
        r.reason || '—',
      ];
    }),
    styles: {
      fontSize: 7,
      cellPadding: 2.2,
      textColor: SLATE_900,
      lineColor: BORDER_COLOR,
      lineWidth: 0.1,
      overflow: 'linebreak',
      valign: 'top',
    },
    headStyles: {
      fillColor: NAVY,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      5: { halign: 'right', fontStyle: 'bold' },
    },
  });

  drawSignaturesBlock(doc, getLastTableY(doc, y), [
    'Agent demandeur',
    'Contrôle / Trésorerie',
    'Direction Générale',
  ]);
  applyFooters(doc, filename);

  if (!context.skipDownload) {
    doc.save(filename);
  }

  await logPdfAudit(
    'Export PDF Rapport Commandes',
    `Export PDF de ${requests.length} commande(s) de ravitaillement.`,
    context.user,
    { filename, count: requests.length, requestedUSD: summary.requestedUSD, requestedCDF: summary.requestedCDF }
  );

  return { filename, summary };
}

/**
 * Exporte la fiche officielle d'une commande de ravitaillement individuelle (A4 portrait).
 */
export async function exportSingleReplenishmentPdf(
  request: ReplenishmentRequest,
  context: PdfExportContext = {}
): Promise<{ filename: string }> {
  const logoDataUrl = await loadOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const filename = buildSingleReplenishmentFilename(request.reference);
  const currency: 'USD' | 'CDF' = request.currency === 'CDF' ? 'CDF' : 'USD';

  let y = drawOfficialHeader(doc, logoDataUrl, {
    subtitle: 'Ets AMANI · Bon Officiel de Demande de Ravitaillement',
    title: request.reference,
    metaLines: [
      `Statut : ${REPLENISHMENT_STATUS_LABELS[request.status] || request.status}`,
      `Date : ${formatDateTime(request.createdAt)}`,
    ],
  });

  y = drawKpiRow(doc, y, [
    {
      label: 'Montant demandé',
      value: formatMoney(Number(request.requestedAmount) || 0, currency),
      note: REPLENISHMENT_TYPE_LABELS[request.requestType] || request.requestType,
      accent: currency === 'USD' ? [5, 150, 105] : [37, 99, 235],
    },
    {
      label: 'Montant approuvé / servi',
      value:
        typeof request.approvedAmount === 'number'
          ? formatMoney(request.approvedAmount, currency)
          : 'En attente',
      note: `Urgence : ${request.urgency.toUpperCase()}`,
      accent: GOLD,
    },
  ]);

  const rows: Array<[string, string]> = [
    ['Référence', request.reference],
    ['Demandeur', `${request.agentName} — ${request.agencyName}`],
    ['Type de demande', REPLENISHMENT_TYPE_LABELS[request.requestType] || request.requestType],
    ['Opérateur / Réseau', request.operator ? OPERATOR_LABELS[request.operator] || request.operator : '—'],
    ['Part cash physique', formatMoney(Number(request.cashAmountPart) || 0, currency)],
    ['Part crédit virtuel', formatMoney(Number(request.virtualAmountPart) || 0, currency)],
    ['Solde cash à la demande', formatMoney(Number(request.projectedCashAtRequest) || 0, currency)],
    ['Solde virtuel à la demande', formatMoney(Number(request.projectedVirtualCreditAtRequest) || 0, currency)],
    ['Motif', request.reason || '—'],
    ...(request.reviewedByName
      ? [['Examiné par', `${request.reviewedByName} (${formatDateTime(request.reviewedAt)})`] as [string, string]]
      : []),
    ...(request.decisionNote ? [['Note de décision', request.decisionNote] as [string, string]] : []),
    ...(request.rejectionReason ? [['Motif du rejet', request.rejectionReason] as [string, string]] : []),
    ...(request.servedByName
      ? [['Servi par', `${request.servedByName} (${formatDateTime(request.servedAt)})`] as [string, string]]
      : []),
    ...(request.serviceNote ? [['Note de service', request.serviceNote] as [string, string]] : []),
  ];

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14 },
    head: [['Rubrique', 'Détail']],
    body: rows,
    styles: {
      fontSize: 8.5,
      cellPadding: 2.8,
      textColor: SLATE_900,
      lineColor: BORDER_COLOR,
      lineWidth: 0.1,
    },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: 'bold', fillColor: [248, 250, 252] },
      1: { cellWidth: 'auto' },
    },
  });

  if (request.history && request.history.length > 0) {
    y = getLastTableY(doc, y) + 6;
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Date & Heure', 'Action', 'Acteur', 'Note']],
      body: request.history.map((h) => [
        formatDateTime(h.timestamp),
        h.action,
        h.actorName,
        h.note || '—',
      ]),
      styles: { fontSize: 7.5, cellPadding: 2.2, lineColor: BORDER_COLOR, lineWidth: 0.1 },
      headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255], fontStyle: 'bold' },
    });
  }

  drawSignaturesBlock(doc, getLastTableY(doc, y), [
    'Agent demandeur',
    'Exécution / Trésorerie',
    'Direction Générale',
  ]);
  applyFooters(doc, filename);

  if (!context.skipDownload) {
    doc.save(filename);
  }

  await logPdfAudit(
    'Export PDF Bon de Commande',
    `Export PDF de la commande ${request.reference} (${formatMoney(Number(request.requestedAmount) || 0, currency)}).`,
    context.user,
    { filename, requestId: request.id, reference: request.reference }
  );

  return { filename };
}

// ============================================================================
// BILLETAGE DE CAISSE
// ============================================================================

export function buildBilletageFilename(
  currency: 'USD' | 'CDF',
  reference?: string | null,
  timestamp = Date.now()
): string {
  const refPart = reference ? `_${sanitizeFileSegment(reference)}` : '';
  return `Ets_AMANI_Billetage_${currency}${refPart}_${getDateStamp(timestamp)}.pdf`;
}

/**
 * Exporte une fiche officielle de billetage de caisse en PDF (A4 portrait).
 */
export async function exportBilletagePdf(
  input: BilletagePdfInput,
  context: PdfExportContext = {}
): Promise<{ filename: string }> {
  const logoDataUrl = await loadOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const filename = buildBilletageFilename(input.currency, input.reference, input.createdAt);

  const discrepancy =
    typeof input.discrepancy === 'number'
      ? input.discrepancy
      : typeof input.declaredAmount === 'number'
        ? input.calculatedTotal - input.declaredAmount
        : null;

  const gapLabel =
    discrepancy === null
      ? 'Non renseigné'
      : Math.abs(discrepancy) < 0.005
        ? 'ÉQUILIBRÉ'
        : discrepancy < 0
          ? `MANQUANT : ${formatMoney(Math.abs(discrepancy), input.currency)}`
          : `EXCÉDENT : ${formatMoney(Math.abs(discrepancy), input.currency)}`;

  let y = drawOfficialHeader(doc, logoDataUrl, {
    subtitle: `Ets AMANI · Fiche Officielle de Billetage (${input.type === 'business' ? 'Entreprise' : 'Personnel'})`,
    title: input.reference ? `Billetage ${input.reference}` : `Billetage ${input.currency}`,
    metaLines: [
      context.user?.displayName ? `Édité par : ${context.user.displayName}` : '',
      input.agencyName || context.agencyLabel || '',
      `Date : ${formatDateTime(input.createdAt || Date.now())}`,
    ].filter(Boolean),
  });

  y = drawKpiRow(doc, y, [
    {
      label: `Total compté (${input.currency})`,
      value: formatMoney(input.calculatedTotal, input.currency),
      note: `${input.lines.filter((l) => l.quantity > 0).length} coupure(s) renseignée(s)`,
      accent: input.currency === 'USD' ? [5, 150, 105] : [37, 99, 235],
    },
    {
      label: 'Montant attendu',
      value:
        typeof input.declaredAmount === 'number'
          ? formatMoney(input.declaredAmount, input.currency)
          : '—',
      note: input.status ? `Statut : ${input.status}` : undefined,
      accent: NAVY,
    },
    {
      label: 'Écart de caisse',
      value: gapLabel,
      accent:
        discrepancy === null || Math.abs(discrepancy) < 0.005
          ? [5, 150, 105]
          : [225, 29, 72],
    },
  ]);

  const activeLines = input.lines.filter((l) => l.quantity > 0);
  const tableLines = activeLines.length > 0 ? activeLines : input.lines;

  autoTable(doc, {
    startY: y,
    margin: { left: 14, right: 14 },
    head: [['Coupure', 'Quantité', 'Sous-total']],
    body: tableLines.map((line) => [
      formatMoney(line.denomination, input.currency),
      line.quantity.toLocaleString('fr-FR'),
      formatMoney(line.subtotal, input.currency),
    ]),
    foot: [
      [
        'TOTAL COMPTÉ',
        tableLines.reduce((acc, l) => acc + l.quantity, 0).toLocaleString('fr-FR'),
        formatMoney(input.calculatedTotal, input.currency),
      ],
    ],
    styles: {
      fontSize: 9,
      cellPadding: 3,
      textColor: SLATE_900,
      lineColor: BORDER_COLOR,
      lineWidth: 0.1,
    },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    footStyles: { fillColor: SLATE_100, textColor: SLATE_900, fontStyle: 'bold' },
    columnStyles: {
      1: { halign: 'center' },
      2: { halign: 'right', fontStyle: 'bold' },
    },
  });

  drawSignaturesBlock(doc, getLastTableY(doc, y), [
    'Caissier / Compteur',
    'Contrôle Interne',
    'Direction Générale',
  ]);
  applyFooters(doc, filename);

  if (!context.skipDownload) {
    doc.save(filename);
  }

  await logPdfAudit(
    'Export PDF Fiche Billetage',
    `Export PDF du billetage ${input.reference || input.currency} (${formatMoney(input.calculatedTotal, input.currency)} · ${gapLabel}).`,
    context.user,
    { filename, currency: input.currency, total: input.calculatedTotal, discrepancy }
  );

  return { filename };
}

// ============================================================================
// RAPPORTS OFFICIELS D'ACTIVITÉ & DE DIRECTION
// ============================================================================

export function buildOfficialReportFilename(reference: string): string {
  return `Ets_AMANI_Rapport_${sanitizeFileSegment(reference)}.pdf`;
}

/**
 * Exporte un rapport officiel complet (résumé, métriques USD/CDF séparées,
 * activités, résultats, données chiffrées, difficultés, incidents, décisions) en PDF (A4 portrait).
 */
export async function exportOfficialReportPdf(
  report: LocalReport,
  context: PdfExportContext = {}
): Promise<{ filename: string }> {
  const logoDataUrl = await loadOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const filename = buildOfficialReportFilename(report.reference || report.id);

  let y = drawOfficialHeader(doc, logoDataUrl, {
    subtitle: `Ets AMANI · Rapport Officiel (${REPORT_STATUS_LABELS[report.status] || report.status})`,
    title: report.title || report.reference,
    metaLines: [
      `Réf : ${report.reference}`,
      `Agence : ${report.agencyName || '—'}`,
      `Auteur : ${report.createdByName || '—'}`,
    ],
  });

  y = drawKpiRow(doc, y, [
    {
      label: 'Période',
      value: REPORT_PERIOD_LABELS[report.period] || report.period,
      note: `Du ${formatDateTime(report.startDate)} au ${formatDateTime(report.endDate)}`,
      accent: NAVY,
    },
    {
      label: 'Opérations',
      value: `${report.metrics?.operationsTotal ?? 0}`,
      note: `${report.metrics?.operationsCompleted ?? 0} terminée(s) · ${report.metrics?.operationsPending ?? 0} en cours`,
      accent: GOLD,
    },
    {
      label: 'Trésorerie nette USD',
      value: formatMoney(Number(report.metrics?.netTreasuryUSD) || 0, 'USD'),
      note: `Opérations : ${formatMoney(Number(report.metrics?.operationsAmountUSD) || 0, 'USD')}`,
      accent: [5, 150, 105],
    },
    {
      label: 'Trésorerie nette CDF',
      value: formatMoney(Number(report.metrics?.netTreasuryCDF) || 0, 'CDF'),
      note: `Opérations : ${formatMoney(Number(report.metrics?.operationsAmountCDF) || 0, 'CDF')}`,
      accent: [37, 99, 235],
    },
  ]);

  const executiveText = report.executiveSummary || report.summary || '';
  if (executiveText) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Résumé exécutif']],
      body: [[executiveText]],
      styles: { fontSize: 8.5, cellPadding: 3, textColor: SLATE_900, lineColor: BORDER_COLOR, lineWidth: 0.1 },
      headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    });
    y = getLastTableY(doc, y) + 5;
  }

  // Synthèse financière détaillée (USD et CDF strictement séparés)
  if (report.metrics) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Indicateur financier (séparation stricte des devises)', 'USD', 'CDF']],
      body: [
        [
          'Volume d’opérations',
          formatMoney(Number(report.metrics.operationsAmountUSD) || 0, 'USD'),
          formatMoney(Number(report.metrics.operationsAmountCDF) || 0, 'CDF'),
        ],
        [
          'Billetages comptés',
          formatMoney(Number(report.metrics.totalBilletageUSD) || 0, 'USD'),
          formatMoney(Number(report.metrics.totalBilletageCDF) || 0, 'CDF'),
        ],
        [
          'Écarts de billetage',
          formatMoney(Number(report.metrics.totalDiscrepancyUSD) || 0, 'USD'),
          formatMoney(Number(report.metrics.totalDiscrepancyCDF) || 0, 'CDF'),
        ],
        [
          'Transferts entrants',
          formatMoney(Number(report.metrics.transfersInUSD) || 0, 'USD'),
          formatMoney(Number(report.metrics.transfersInCDF) || 0, 'CDF'),
        ],
        [
          'Transferts sortants',
          formatMoney(Number(report.metrics.transfersOutUSD) || 0, 'USD'),
          formatMoney(Number(report.metrics.transfersOutCDF) || 0, 'CDF'),
        ],
        [
          'Dettes actives',
          formatMoney(Number(report.metrics.activeDebtsUSD) || 0, 'USD'),
          formatMoney(Number(report.metrics.activeDebtsCDF) || 0, 'CDF'),
        ],
      ],
      styles: { fontSize: 8, cellPadding: 2.3, textColor: SLATE_900, lineColor: BORDER_COLOR, lineWidth: 0.1 },
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        1: { halign: 'right', fontStyle: 'bold' },
        2: { halign: 'right', fontStyle: 'bold' },
      },
    });
    y = getLastTableY(doc, y) + 5;
  }

  if (report.activities && report.activities.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Activité', 'Responsable', 'Date / Lieu', 'Statut', 'Résultat']],
      body: report.activities.map((a) => [
        `${a.title}${a.description ? `\n${a.description}` : ''}`,
        a.responsibleName || '—',
        `${a.date || ''}${a.location ? ` · ${a.location}` : ''}`.trim() || '—',
        a.status.replace(/_/g, ' '),
        a.result || '—',
      ]),
      styles: { fontSize: 7.5, cellPadding: 2.2, lineColor: BORDER_COLOR, lineWidth: 0.1 },
      headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255], fontStyle: 'bold' },
    });
    y = getLastTableY(doc, y) + 5;
  }

  if (report.quantitativeData && report.quantitativeData.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Indicateur chiffré', 'Prévu', 'Réalisé', 'Écart', 'Unité']],
      body: report.quantitativeData.map((q) => [
        q.indicator,
        String(q.planned ?? 0),
        String(q.achieved ?? 0),
        String(q.variance ?? 0),
        q.unit || '—',
      ]),
      styles: { fontSize: 7.8, cellPadding: 2.2, lineColor: BORDER_COLOR, lineWidth: 0.1 },
      headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255], fontStyle: 'bold' },
    });
    y = getLastTableY(doc, y) + 5;
  }

  if (report.difficulties && report.difficulties.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Difficulté', 'Gravité', 'Impact', 'Action menée', 'Statut']],
      body: report.difficulties.map((d) => [
        d.issue,
        d.severity,
        d.impact || '—',
        d.actionTaken || '—',
        d.status.replace(/_/g, ' '),
      ]),
      styles: { fontSize: 7.5, cellPadding: 2.2, lineColor: BORDER_COLOR, lineWidth: 0.1 },
      headStyles: { fillColor: [180, 83, 9], textColor: [255, 255, 255], fontStyle: 'bold' },
    });
    y = getLastTableY(doc, y) + 5;
  }

  if (report.incidents && report.incidents.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Incident', 'Date / Lieu', 'Impact', 'Mesures prises']],
      body: report.incidents.map((inc) => [
        `${inc.type}: ${inc.description}`,
        `${inc.dateTime || ''} ${inc.location || ''}`.trim() || '—',
        inc.impact || '—',
        inc.measuresTaken || '—',
      ]),
      styles: { fontSize: 7.5, cellPadding: 2.2, lineColor: BORDER_COLOR, lineWidth: 0.1 },
      headStyles: { fillColor: [190, 18, 60], textColor: [255, 255, 255], fontStyle: 'bold' },
    });
    y = getLastTableY(doc, y) + 5;
  }

  if (report.recommendations && report.recommendations.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Recommandation', 'Priorité', 'Action proposée', 'Échéance']],
      body: report.recommendations.map((rec) => [
        rec.recommendation,
        rec.priority,
        rec.proposedAction || '—',
        rec.deadline || '—',
      ]),
      styles: { fontSize: 7.5, cellPadding: 2.2, lineColor: BORDER_COLOR, lineWidth: 0.1 },
      headStyles: { fillColor: [30, 64, 175], textColor: [255, 255, 255], fontStyle: 'bold' },
    });
    y = getLastTableY(doc, y) + 5;
  }

  if (report.notes) {
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14 },
      head: [['Observations / Notes complémentaires']],
      body: [[report.notes]],
      styles: { fontSize: 8.2, cellPadding: 2.8, lineColor: BORDER_COLOR, lineWidth: 0.1 },
      headStyles: { fillColor: SLATE_600, textColor: [255, 255, 255], fontStyle: 'bold' },
    });
    y = getLastTableY(doc, y) + 5;
  }

  drawSignaturesBlock(doc, y, [
    'Auteur du rapport',
    'Supervision / Contrôle',
    'Direction Générale',
  ]);
  applyFooters(doc, filename);

  if (!context.skipDownload) {
    doc.save(filename);
  }

  await logPdfAudit(
    'Export PDF Rapport Officiel',
    `Export PDF du rapport ${report.reference} (« ${report.title} ») pour ${report.agencyName}.`,
    context.user,
    { filename, reportId: report.id, reference: report.reference }
  );

  return { filename };
}
