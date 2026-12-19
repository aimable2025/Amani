import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { OFFICIAL_LOGO_SRC } from '../components/common/OfficialLogo';
import type { LocalInterAgencyTransfer } from '../lib/db';
import type { AppUser } from '../types/auth';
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

async function loadOfficialLogoDataUrl(): Promise<string | null> {
  if (cachedLogoDataUrl !== undefined) {
    return cachedLogoDataUrl;
  }
  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    return null;
  }
  try {
    const response = await fetch(OFFICIAL_LOGO_SRC);
    if (!response.ok) {
      cachedLogoDataUrl = null;
      return null;
    }
    const blob = await response.blob();
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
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
    context.agencyLabel || context.filterDescription || 'Toutes les agences autorisées',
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
