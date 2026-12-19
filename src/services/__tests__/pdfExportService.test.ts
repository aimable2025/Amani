import { describe, expect, it } from 'vitest';
import type { LocalInterAgencyTransfer } from '../../lib/db';
import type { Operation } from '../../types/operation';
import {
  buildOperationsReportFilename,
  buildSingleOperationFilename,
  buildSingleTransferFilename,
  buildTransfersReportFilename,
  computeOperationsReportSummary,
  computeTransfersReportSummary,
  exportOperationsReportPdf,
  exportSingleOperationPdf,
  exportSingleTransferPdf,
  exportTransfersReportPdf,
} from '../PdfExportService';

const SAMPLE_TRANSFERS: LocalInterAgencyTransfer[] = [
  {
    id: 'trf-1',
    reference: 'TRF-20261219-ABCD',
    transferType: 'argent_physique',
    sourceAgencyId: 'ag-1',
    sourceAgencyName: 'Agence Goma Centre',
    targetAgencyId: 'ag-2',
    targetAgencyName: 'Agence Bukavu',
    amount: 1200,
    currency: 'USD',
    operatorOrChannel: 'Convoyage interne',
    reason: 'Ravitaillement guichet',
    status: 'recu',
    initiatedBy: 'u-1',
    initiatedByName: 'Agent A',
    initiatedByRole: 'agent',
    validatedBy: 'dg-1',
    validatedByName: 'DG',
    validatedAt: 1_700_000_100_000,
    receivedBy: 'u-2',
    receivedByName: 'Agent B',
    receivedAt: 1_700_000_200_000,
    syncStatus: 'synced',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_200_000,
  },
  {
    id: 'trf-2',
    reference: 'TRF-20261219-WXYZ',
    transferType: 'argent_virtuel',
    sourceAgencyId: 'ag-1',
    sourceAgencyName: 'Agence Goma Centre',
    targetAgencyId: 'ag-3',
    targetAgencyName: 'Agence Kinshasa',
    amount: 350000,
    currency: 'CDF',
    operatorOrChannel: 'Vodacom M-Pesa',
    reason: 'Équilibrage flotte',
    status: 'en_attente_validation',
    initiatedBy: 'u-1',
    initiatedByName: 'Agent A',
    initiatedByRole: 'agent',
    syncStatus: 'pending',
    createdAt: 1_700_001_000_000,
    updatedAt: 1_700_001_000_000,
  },
];

const SAMPLE_OPERATIONS: Operation[] = [
  {
    id: 'op-1',
    operationNumber: 'OP-20261219-001',
    type: 'depot',
    serviceCategory: 'depot_physique',
    workflowState: 'cloturee',
    title: 'Dépôt client USD',
    description: 'Dépôt guichet principal',
    priority: 'normal',
    status: 'termine',
    agencyId: 'ag-1',
    agencyName: 'Agence Goma Centre',
    assignedAgentIds: ['u-1'],
    assignedAgentNames: ['Agent A'],
    createdBy: 'u-1',
    createdByName: 'Agent A',
    createdByRole: 'agent',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_500_000,
    amount: 500,
    currency: 'USD',
    amountSent: 500,
    sentCurrency: 'USD',
    syncStatus: 'synced',
    stepHistory: [
      {
        id: 'ev-1',
        step: 'demande',
        label: 'Demande créée',
        actorUid: 'u-1',
        actorName: 'Agent A',
        actorRole: 'agent',
        timestamp: 1_700_000_000_000,
      },
    ],
  },
  {
    id: 'op-2',
    operationNumber: 'OP-20261219-002',
    type: 'transfert',
    serviceCategory: 'change_virtuel',
    workflowState: 'en_attente',
    title: 'Change virtuel Airtel CDF',
    description: 'Demande client en attente',
    priority: 'urgent',
    status: 'en_cours',
    agencyId: 'ag-1',
    agencyName: 'Agence Goma Centre',
    assignedAgentIds: ['u-1'],
    assignedAgentNames: ['Agent A'],
    createdBy: 'u-1',
    createdByName: 'Agent A',
    createdByRole: 'agent',
    createdAt: 1_700_001_000_000,
    updatedAt: 1_700_001_000_000,
    amount: 200000,
    currency: 'CDF',
    amountSent: 200000,
    sentCurrency: 'CDF',
    syncStatus: 'pending',
  },
];

describe('PdfExportService — génération PDF officielle Ets AMANI', () => {
  it('sépare strictement les totaux USD et CDF pour les transferts', () => {
    const summary = computeTransfersReportSummary(SAMPLE_TRANSFERS);
    expect(summary.totalCount).toBe(2);
    expect(summary.receivedCount).toBe(1);
    expect(summary.pendingCount).toBe(1);
    expect(summary.unsyncedCount).toBe(1);
    expect(summary.totalUSD).toBe(1200);
    expect(summary.totalCDF).toBe(350000);
    expect(summary.receivedUSD).toBe(1200);
    expect(summary.pendingCDF).toBe(350000);
  });

  it('sépare strictement les totaux USD et CDF pour les opérations', () => {
    const summary = computeOperationsReportSummary(SAMPLE_OPERATIONS);
    expect(summary.totalCount).toBe(2);
    expect(summary.closedCount).toBe(1);
    expect(summary.pendingCount).toBe(1);
    expect(summary.totalUSD).toBe(500);
    expect(summary.totalCDF).toBe(200000);
    expect(summary.closedUSD).toBe(500);
    expect(summary.closedCDF).toBe(0);
  });

  it('génère des noms de fichiers PDF sûrs et normalisés', () => {
    const ts = new Date('2026-12-19T10:00:00Z').getTime();
    expect(buildTransfersReportFilename(ts)).toBe('EtsAmani_Rapport_Transferts_2026-12-19.pdf');
    expect(buildOperationsReportFilename(ts)).toBe('EtsAmani_Rapport_Operations_2026-12-19.pdf');
    expect(buildSingleTransferFilename('TRF/2026 01')).toBe('EtsAmani_Transfert_TRF_2026_01.pdf');
    expect(buildSingleOperationFilename('OP#2026-001')).toBe('EtsAmani_Operation_OP_2026-001.pdf');
  });

  it('génère les 4 documents PDF sans erreur en mode skipDownload', async () => {
    const trfReport = await exportTransfersReportPdf(SAMPLE_TRANSFERS, { skipDownload: true });
    expect(trfReport.filename).toMatch(/^EtsAmani_Rapport_Transferts_.*\.pdf$/);
    expect(trfReport.summary.totalUSD).toBe(1200);

    const trfSingle = await exportSingleTransferPdf(SAMPLE_TRANSFERS[0], { skipDownload: true });
    expect(trfSingle.filename).toBe('EtsAmani_Transfert_TRF-20261219-ABCD.pdf');

    const opReport = await exportOperationsReportPdf(SAMPLE_OPERATIONS, { skipDownload: true });
    expect(opReport.filename).toMatch(/^EtsAmani_Rapport_Operations_.*\.pdf$/);
    expect(opReport.summary.totalCDF).toBe(200000);

    const opSingle = await exportSingleOperationPdf(SAMPLE_OPERATIONS[0], { skipDownload: true });
    expect(opSingle.filename).toBe('EtsAmani_Operation_OP-20261219-001.pdf');
  });
});
