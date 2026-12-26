import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LocalInterAgencyTransfer } from '../../lib/db';
import type {
  FinancialTransaction,
  ReplenishmentRequest,
} from '../../types/financialSupervision';
import {
  buildSafeCsv,
  exportReplenishmentsCsv,
  exportTransactionsCsv,
  exportTransfersCsv,
  sanitizeCsvCell,
} from '../CsvExportService';

describe('CsvExportService — Export CSV/Excel sécurisé et séparation USD/CDF', () => {
  it('neutralise les formules Excel dangereuses et échappe les caractères spéciaux RFC 4180', () => {
    expect(sanitizeCsvCell('=CMD|\' /C calc\'!A0')).toBe("'=CMD|' /C calc'!A0");
    expect(sanitizeCsvCell('+1+1')).toBe("'+1+1");
    expect(sanitizeCsvCell('-500')).toBe("'-500");
    expect(sanitizeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell('Agence; "Nord"')).toBe('"Agence; ""Nord"""');
    expect(sanitizeCsvCell(125.5)).toBe('125.5');
    expect(sanitizeCsvCell(null)).toBe('');

    const csv = buildSafeCsv(['Nom', 'Note'], [['Alice', 'OK']]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Nom;Note\r\nAlice;OK');
  });

  it('exporte les transferts en séparant strictement USD et CDF', () => {
    const transfers: LocalInterAgencyTransfer[] = [
      {
        id: 'tr-1',
        reference: 'TRF-001',
        transferType: 'argent_physique',
        sourceAgencyId: 'ag-1',
        sourceAgencyName: 'Goma',
        targetAgencyId: 'ag-2',
        targetAgencyName: 'Bukavu',
        amount: 250,
        currency: 'USD',
        reason: '=HYPERLINK("http://evil.test")',
        status: 'recu',
        initiatedBy: 'u1',
        initiatedByName: 'Agent A',
        initiatedByRole: 'agent',
        syncStatus: 'synced',
        createdAt: 1735000000000,
        updatedAt: 1735000000000,
      },
      {
        id: 'tr-2',
        reference: 'TRF-002',
        transferType: 'argent_virtuel',
        sourceAgencyId: 'ag-1',
        sourceAgencyName: 'Goma',
        targetAgencyId: 'ag-2',
        targetAgencyName: 'Bukavu',
        amount: 500000,
        currency: 'CDF',
        reason: 'Approvisionnement',
        status: 'valide',
        initiatedBy: 'u1',
        initiatedByName: 'Agent A',
        initiatedByRole: 'agent',
        syncStatus: 'pending',
        createdAt: 1735000100000,
        updatedAt: 1735000100000,
      },
    ];

    const res = exportTransfersCsv(transfers, { agencyLabel: 'Goma', skipDownload: true });
    expect(res.rowCount).toBe(2);
    expect(res.fileName).toMatch(/^ets-amani-transferts-goma-\d{8}\.csv$/);
    expect(res.csvContent.startsWith('\uFEFF')).toBe(true);
    expect(res.csvContent).toContain("'=HYPERLINK(");
    expect(res.csvContent).toContain('TOTAL USD;;;;;;250;USD');
    expect(res.csvContent).toContain('TOTAL CDF;;;;;;500000;CDF');
  });

  it('exporte les transactions et commandes DG avec totaux USD et CDF séparés', () => {
    const transactions: FinancialTransaction[] = [
      {
        id: 'tx-1',
        idempotencyKey: 'k-1',
        reference: 'TX-001',
        transactionType: 'depot_client',
        agentId: 'ag-u1',
        agentName: 'Agent Kivu',
        agencyId: 'ag-1',
        agencyName: 'Goma',
        operator: 'vodacom',
        currency: 'USD',
        amount: 100,
        feeAmount: 2,
        commissionAmount: 1,
        physicalCashDelta: 100,
        virtualCreditDelta: -100,
        reconciliationStatus: 'non_rapprochee',
        status: 'validee',
        syncLifecycle: 'synchronisee',
        syncStatus: 'synced',
        deviceTimestamp: 1735000000000,
        createdAt: 1735000000000,
        updatedAt: 1735000000000,
      },
    ];

    const txRes = exportTransactionsCsv(transactions, { scopeLabel: 'Goma', skipDownload: true });
    expect(txRes.rowCount).toBe(1);
    expect(txRes.csvContent).toContain('TOTAL USD;;;;;;;100;USD');
    expect(txRes.csvContent).toContain('TOTAL CDF;;;;;;;0;CDF');

    const requests: ReplenishmentRequest[] = [
      {
        id: 'req-1',
        reference: 'CMD-001',
        idempotencyKey: 'rk-1',
        agentId: 'ag-u1',
        agentName: 'Agent Kivu',
        agencyId: 'ag-1',
        agencyName: 'Goma',
        requestType: 'credit_virtuel',
        currency: 'CDF',
        requestedAmount: 750000,
        reason: 'Pic activité',
        urgency: 'urgente',
        projectedCashAtRequest: 0,
        projectedVirtualCreditAtRequest: 0,
        status: 'en_attente',
        history: [],
        syncStatus: 'synced',
        createdAt: 1735000000000,
        updatedAt: 1735000000000,
      },
    ];

    const reqRes = exportReplenishmentsCsv(requests, { scopeLabel: 'Goma', skipDownload: true });
    expect(reqRes.rowCount).toBe(1);
    expect(reqRes.csvContent).toContain('TOTAL USD;;;;;;0;USD');
    expect(reqRes.csvContent).toContain('TOTAL CDF;;;;;;750000;CDF');
  });
});

describe('firestore.rules — vérifications structurelles de sécurité', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');

  it('possède des accolades équilibrées et le déni par défaut final', () => {
    const openCount = (rules.match(/\{/g) || []).length;
    const closeCount = (rules.match(/\}/g) || []).length;
    expect(openCount).toBe(closeCount);
    expect(rules).toMatch(/match \/\{document=\*\*\}[\s\S]*allow read, write: if false;/);
  });

  it('inclut les durcissements RBAC et d’immutabilité audités', () => {
    expect(rules).toMatch(/match \/auditLogs\/\{logId\}[\s\S]*'actorUid' in request\.resource\.data/);
    expect(rules).toMatch(
      /match \/interAgencyTransfers\/\{transferId\}[\s\S]*request\.resource\.data\.get\('targetAgencyId', null\) == resource\.data\.get\('targetAgencyId', null\)[\s\S]*request\.resource\.data\.get\('currency', null\) == resource\.data\.get\('currency', null\)/
    );
    expect(rules).toMatch(
      /match \/notifications\/\{notificationId\}[\s\S]*affectedKeys\(\)\.hasOnly\(\[\s*'readBy',\s*'acknowledgedBy',\s*'updatedAt'\s*\]\)/
    );
    expect(rules).toMatch(
      /match \/salaryAdvances\/\{advanceId\}[\s\S]*allow read: if[\s\S]*\(isAdministrateurAgence\(\) \|\| isAgent\(\)\)/
    );
    expect(rules).toMatch(
      /match \/reports\/\{reportId\}[\s\S]*request\.resource\.data\.get\('status', ''\) in \[\s*'brouillon',\s*'retourne',\s*'soumis'\s*\]/
    );
  });
});
