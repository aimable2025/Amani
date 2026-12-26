import { describe, expect, it } from 'vitest';
import type { LocalInterAgencyTransfer, LocalReport } from '../../lib/db';
import type { FinancialTransaction, ReplenishmentRequest } from '../../types/financialSupervision';
import type { Operation } from '../../types/operation';
import {
  buildOperationsReportFilename,
  buildSingleOperationFilename,
  buildSingleTransferFilename,
  buildTransfersReportFilename,
  computeOperationsReportSummary,
  computeReplenishmentsReportSummary,
  computeTransactionsReportSummary,
  computeTransfersReportSummary,
  exportBilletagePdf,
  exportOfficialReportPdf,
  exportOperationsReportPdf,
  exportReplenishmentsReportPdf,
  exportSingleOperationPdf,
  exportSingleReplenishmentPdf,
  exportSingleTransferPdf,
  exportTransactionsReportPdf,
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

  it('génère les PDF transactions, commandes, billetage et rapport officiel', async () => {
    const baseTxFields = {
      physicalCashDelta: 0,
      virtualCreditDelta: 0,
      reconciliationStatus: 'non_rapprochee' as const,
      syncLifecycle: 'synchronisee' as const,
    };

    const sampleTxs: FinancialTransaction[] = [
      {
        ...baseTxFields,
        id: 'tx-1',
        idempotencyKey: 'k-1',
        reference: 'TX-001',
        transactionType: 'depot_client',
        agentId: 'u-1',
        agentName: 'Agent A',
        agencyId: 'ag-1',
        agencyName: 'Agence Goma',
        operator: 'vodacom',
        currency: 'USD',
        amount: 300,
        feeAmount: 0,
        commissionAmount: 0,
        status: 'validee',
        deviceTimestamp: 1_700_000_000_000,
        syncStatus: 'synced',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
      {
        ...baseTxFields,
        id: 'tx-2',
        idempotencyKey: 'k-2',
        reference: 'TX-002',
        transactionType: 'transaction_virtuelle',
        virtualServiceStatus: 'recu',
        agentId: 'u-1',
        agentName: 'Agent A',
        agencyId: 'ag-1',
        agencyName: 'Agence Goma',
        operator: 'airtel',
        currency: 'CDF',
        amount: 150000,
        feeAmount: 0,
        commissionAmount: 0,
        status: 'validee',
        deviceTimestamp: 1_700_000_000_000,
        syncStatus: 'synced',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
      {
        ...baseTxFields,
        id: 'tx-3',
        idempotencyKey: 'k-3',
        reference: 'TX-003',
        transactionType: 'transaction_virtuelle',
        virtualServiceStatus: 'servi',
        agentId: 'u-1',
        agentName: 'Agent A',
        agencyId: 'ag-1',
        agencyName: 'Agence Goma',
        operator: 'orange',
        currency: 'USD',
        amount: 100,
        feeAmount: 0,
        commissionAmount: 0,
        status: 'validee',
        deviceTimestamp: 1_700_000_000_000,
        syncStatus: 'synced',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ];

    const txSummary = computeTransactionsReportSummary(sampleTxs);
    expect(txSummary.depotsUSD).toBe(300);
    expect(txSummary.virtuelsRecusCDF).toBe(150000);
    expect(txSummary.virtuelsServisUSD).toBe(100);
    const txPdf = await exportTransactionsReportPdf(sampleTxs, { skipDownload: true });
    expect(txPdf.filename).toMatch(/^Ets_AMANI_Transactions_.*\.pdf$/);

    const sampleReqs: ReplenishmentRequest[] = [
      {
        id: 'req-1',
        reference: 'CMD-001',
        idempotencyKey: 'rk-1',
        agentId: 'u-1',
        agentName: 'Agent A',
        agencyId: 'ag-1',
        agencyName: 'Agence Goma',
        requestType: 'mixte',
        currency: 'USD',
        requestedAmount: 1000,
        approvedAmount: 800,
        cashAmountPart: 600,
        virtualAmountPart: 400,
        operator: 'vodacom',
        reason: 'Rupture cash',
        urgency: 'urgente',
        projectedCashAtRequest: 50,
        projectedVirtualCreditAtRequest: 100,
        status: 'servie',
        history: [],
        syncStatus: 'synced',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      } as ReplenishmentRequest,
    ];

    const reqSummary = computeReplenishmentsReportSummary(sampleReqs);
    expect(reqSummary.requestedUSD).toBe(1000);
    expect(reqSummary.servedUSD).toBe(800);
    expect(reqSummary.servedCount).toBe(1);

    const reqPdf = await exportReplenishmentsReportPdf(sampleReqs, { skipDownload: true });
    expect(reqPdf.filename).toMatch(/^Ets_AMANI_Commandes_Ravitaillement_.*\.pdf$/);

    const reqSinglePdf = await exportSingleReplenishmentPdf(sampleReqs[0], { skipDownload: true });
    expect(reqSinglePdf.filename).toBe('Ets_AMANI_Commande_CMD-001.pdf');

    const billPdf = await exportBilletagePdf(
      {
        reference: 'BIL-001',
        currency: 'USD',
        type: 'business',
        lines: [
          { denomination: 100, quantity: 5, subtotal: 500 },
          { denomination: 20, quantity: 5, subtotal: 100 },
        ],
        calculatedTotal: 600,
        declaredAmount: 600,
        discrepancy: 0,
      },
      { skipDownload: true }
    );
    expect(billPdf.filename).toMatch(/^Ets_AMANI_Billetage_USD_BIL-001_.*\.pdf$/);

    const sampleReport = {
      id: 'rep-1',
      reference: 'RPT-2026-001',
      title: 'Rapport journalier Gombe',
      type: 'quotidien',
      period: 'aujourd_hui',
      startDate: 1_700_000_000_000,
      endDate: 1_700_086_399_000,
      agencyId: 'ag-1',
      agencyName: 'Agence Goma',
      status: 'soumis',
      summary: 'Journée normale.',
      metrics: {
        totalBilletageUSD: 600,
        totalBilletageCDF: 100000,
        totalDiscrepancyUSD: 0,
        totalDiscrepancyCDF: 0,
        billetageCount: 1,
        operationsTotal: 5,
        operationsCompleted: 4,
        operationsPending: 1,
        operationsAmountUSD: 900,
        operationsAmountCDF: 250000,
        smsOperationsCount: 0,
        activeDebtsUSD: 0,
        activeDebtsCDF: 0,
        transfersInUSD: 0,
        transfersOutUSD: 0,
        transfersInCDF: 0,
        transfersOutCDF: 0,
        netTreasuryUSD: 900,
        netTreasuryCDF: 250000,
      },
      createdBy: 'u-1',
      createdByName: 'Agent A',
      createdByRole: 'agent',
      syncStatus: 'synced',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    } as LocalReport;

    const repPdf = await exportOfficialReportPdf(sampleReport, { skipDownload: true });
    expect(repPdf.filename).toBe('Ets_AMANI_Rapport_RPT-2026-001.pdf');
  });
});
