import fs from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../lib/db';
import { buildAccountingStatementReport } from '../AccountingStatementsService';
import { assertAgencyIsOperational } from '../AgencyDatabaseService';
import {
  getCombinedAuditLogs,
  recordAuditLog,
  verifyAuditHashChain,
} from '../AuditService';
import {
  closeCashSession,
  computeConsolidatedAgencyLiquidity,
  openCashSession,
  validateCashSession,
} from '../CashSessionService';
import {
  createDebtRecord,
  initiateInterAgencyTransfer,
  recordDebtRepayment,
  updateInterAgencyTransferStatus,
} from '../EnterpriseOperationsService';
import { allocateInitialEndowment } from '../FundAllocationService';
import { detectSeparationOfDutiesConflicts } from '../OperationPermissionService';
import {
  DEFAULT_SECURITY_POLICY,
  isSessionInvalidatedByForceReauth,
  recordSessionLoginTimestamp,
} from '../SecurityPolicyService';
import {
  createServiceOperation,
  validateOrCloseServiceOperation,
} from '../ServiceOperationWorkflowService';
import {
  AGENCY_ADMIN_BUKAVU,
  AGENCY_ADMIN_GOMA,
  AGENT_GOMA_1,
  AGENT_GOMA_2,
  DG_USER,
  SYS_ADMIN_USER,
  createTestActor,
  resetFinancialTestDatabase,
} from './testHelpers';

async function resetInstitutionalTestData(): Promise<void> {
  await resetFinancialTestDatabase();
  await Promise.all([
    db.agencies.clear(),
    db.operations.clear(),
    db.billetages.clear(),
    db.cashSessions.clear(),
    db.auditLogs.clear(),
    db.debts.clear(),
    db.interAgencyTransfers.clear(),
  ]);
  if (typeof localStorage !== 'undefined') {
    localStorage.clear();
  }
}

describe('Évolution Institutionnelle Ets AMANI (Phases 1 à 6)', () => {
  beforeEach(async () => {
    await resetInstitutionalTestData();
  });

  it('Phase 1 — Force-reauth invalide les anciennes sessions sans déconnecter l’émetteur ni les sessions récentes', () => {
    const now = Date.now();
    const policy = {
      ...DEFAULT_SECURITY_POLICY,
      forceReauth: true,
      forceReauthIssuedAt: now,
      updatedByUid: SYS_ADMIN_USER.uid,
    };

    recordSessionLoginTimestamp(AGENT_GOMA_1.uid, now - 60_000);
    expect(
      isSessionInvalidatedByForceReauth({
        uid: AGENT_GOMA_1.uid,
        policy,
        firebaseLastSignInTime: new Date(now - 60_000).toISOString(),
      }),
    ).toBe(true);

    // Nouvelle connexion postérieure au décret -> valide
    recordSessionLoginTimestamp(AGENT_GOMA_2.uid, now + 5_000);
    expect(
      isSessionInvalidatedByForceReauth({
        uid: AGENT_GOMA_2.uid,
        policy,
        firebaseLastSignInTime: new Date(now + 5_000).toISOString(),
      }),
    ).toBe(false);

    // L'Admin Système qui vient d'émettre la directive reste connecté
    recordSessionLoginTimestamp(SYS_ADMIN_USER.uid, now - 1_000);
    expect(
      isSessionInvalidatedByForceReauth({
        uid: SYS_ADMIN_USER.uid,
        policy,
      }),
    ).toBe(false);
  });

  it('Phase 2 — Détecte les conflits de séparation des responsabilités (SoD) et bloque les agences suspendues', async () => {
    const conflicts = detectSeparationOfDutiesConflicts([
      'op.receive_cash',
      'op.supervise_validate',
      'op.execute_deposit',
      'op.reconcile',
      'op.prepare_bordereau',
      'op.confirm_handover',
    ]);
    expect(conflicts.map((c) => c.code)).toEqual(
      expect.arrayContaining([
        'CASH_AND_SUPERVISE',
        'EXECUTE_AND_RECONCILE',
        'PREPARE_AND_CONFIRM_HANDOVER',
      ]),
    );

    const now = Date.now();
    await db.agencies.put({
      id: 'ag-susp-1',
      name: 'Agence Suspendue',
      code: 'SUSP',
      country: 'RDC',
      status: 'suspended',
      syncStatus: 'synced',
      createdAt: now,
      updatedAt: now,
    });

    await expect(assertAgencyIsOperational('ag-susp-1')).rejects.toThrow(/suspendue/i);
  });

  it('Phase 3 — Applique le contrôle 4 yeux sur la clôture des opérations de service', async () => {
    const now = Date.now();
    await db.agencies.put({
      id: 'ag-goma-1',
      name: 'Agence Goma Centre',
      code: 'GOM',
      country: 'RDC',
      status: 'active',
      syncStatus: 'synced',
      createdAt: now,
      updatedAt: now,
    });

    await allocateInitialEndowment({
      targetAgent: {
        uid: AGENT_GOMA_1.uid,
        displayName: AGENT_GOMA_1.displayName,
        agencyId: 'ag-goma-1',
        agencyName: 'Agence Goma Centre',
      },
      currency: 'USD',
      initialPhysicalCash: 1000,
      initialVirtualCredit: 5000,
      centralFundingSource: 'Coffre Central',
      reason: 'Dotation test 4 yeux',
      actor: DG_USER,
    });

    const multiAgent = createTestActor({
      ...AGENT_GOMA_1,
      permissions: [
        'op.execute_deposit',
        'op.receive_cash',
        'op.count_cash',
        'op.supervise_validate',
        'op.custom_configured',
      ],
    });

    const outcome = await createServiceOperation(
      {
        serviceCategory: 'depot_physique',
        agencyId: 'ag-goma-1',
        agencyName: 'Agence Goma Centre',
        requestedByName: 'Client Test',
        amountSent: 500,
        sentCurrency: 'USD',
        operatorName: 'Vodacom M-Pesa',
        markCashReceived: true,
        markCashCounted: true,
        executeNow: true,
        recordInStockLedger: true,
      },
      multiAgent,
    );

    // Auto-clôture bloquée par le principe des 4 yeux même avec op.supervise_validate
    await expect(
      validateOrCloseServiceOperation(outcome.operation.id, { notes: 'Auto-test' }, multiAgent),
    ).rejects.toThrow(/4 yeux/i);

    // Un administrateur d'agence tiers peut clôturer
    const closed = await validateOrCloseServiceOperation(
      outcome.operation.id,
      { notes: 'Contrôle superviseur OK' },
      AGENCY_ADMIN_GOMA,
    );
    expect(closed.workflowState).toBe('cloturee');
    expect(closed.validatedByUid).toBe(AGENCY_ADMIN_GOMA.uid);
  });

  it('Phase 4 — Gère les sessions de caisse (ouverture unique, écart + anomalie, validation 4 yeux) et déduplique les billetages', async () => {
    const now = Date.now();
    await db.agencies.put({
      id: 'ag-goma-1',
      name: 'Agence Goma Centre',
      code: 'GOM',
      country: 'RDC',
      status: 'active',
      syncStatus: 'synced',
      createdAt: now,
      updatedAt: now,
    });

    const session = await openCashSession(
      {
        agencyId: 'ag-goma-1',
        agencyName: 'Agence Goma Centre',
        currency: 'USD',
        openingBalance: 1000,
      },
      AGENT_GOMA_1,
    );

    // Deuxième session simultanée bloquée
    await expect(
      openCashSession(
        {
          agencyId: 'ag-goma-1',
          agencyName: 'Agence Goma Centre',
          currency: 'USD',
          openingBalance: 200,
        },
        AGENT_GOMA_1,
      ),
    ).rejects.toThrow(/déjà ouverte/i);

    // Fermeture avec écart sans justification -> refusée
    await expect(
      closeCashSession(
        {
          sessionId: session.id,
          countedClosingBalance: 950,
        },
        AGENT_GOMA_1,
      ),
    ).rejects.toThrow(/justification écrite est obligatoire/i);

    // Fermeture avec écart justifié -> lève anomalie
    const closedWithVariance = await closeCashSession(
      {
        sessionId: session.id,
        countedClosingBalance: 950,
        varianceJustification: 'Billet endommagé isolé pour contrôle',
      },
      AGENT_GOMA_1,
    );
    expect(closedWithVariance.status).toBe('ecart_signale');
    expect(closedWithVariance.varianceAmount).toBe(-50);

    const anomalies = await db.financialAnomalies.toArray();
    expect(anomalies.some((a) => a.dedupKey === `cash-session-variance:${session.id}`)).toBe(true);

    // Validation par le caissier lui-même bloquée (4 yeux)
    await expect(
      validateCashSession(session.id, 'Auto-validation', AGENT_GOMA_1),
    ).rejects.toThrow(/4 yeux/i);

    // Validation par un autre agent sans droit de supervision bloquée
    await expect(
      validateCashSession(session.id, 'Validation non autorisée', AGENT_GOMA_2),
    ).rejects.toThrow(/Accès refusé/i);

    // Validation par l'admin d'agence réussie
    const validated = await validateCashSession(session.id, 'Écart documenté', AGENCY_ADMIN_GOMA);
    expect(validated.status).toBe('validee');
    expect(validated.validatedByUid).toBe(AGENCY_ADMIN_GOMA.uid);

    // Test déduplication liquidité lorsque pas de stock agent : ignore billetage personal/cancelled
    await db.cashSessions.clear();
    await db.billetages.bulkPut([
      {
        id: 'bil-personal',
        type: 'personal',
        userId: AGENT_GOMA_1.uid,
        agencyId: 'ag-goma-1',
        currency: 'USD',
        calculatedTotal: 9999,
        status: 'completed',
        syncStatus: 'synced',
        createdAt: now - 1000,
        updatedAt: now - 1000,
      },
      {
        id: 'bil-old',
        type: 'business',
        userId: AGENT_GOMA_1.uid,
        agencyId: 'ag-goma-1',
        currency: 'USD',
        calculatedTotal: 400,
        status: 'completed',
        syncStatus: 'synced',
        createdAt: now - 500,
        updatedAt: now - 500,
      },
      {
        id: 'bil-latest',
        type: 'business',
        userId: AGENT_GOMA_1.uid,
        agencyId: 'ag-goma-1',
        currency: 'USD',
        calculatedTotal: 750,
        status: 'completed',
        syncStatus: 'synced',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const liquidity = await computeConsolidatedAgencyLiquidity('ag-goma-1');
    expect(liquidity.physicalCashUSD).toBe(750);
    expect(liquidity.source).toBe('latest_billetage');
  });

  it('Phases 4 & 5 — Enregistre les écritures ledger sur dettes/transferts et génère les états comptables USD/CDF', async () => {
    const now = Date.now();
    await db.agencies.bulkPut([
      {
        id: 'ag-goma-1',
        name: 'Agence Goma Centre',
        code: 'GOM',
        country: 'RDC',
        status: 'active',
        syncStatus: 'synced',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ag-bukavu-1',
        name: 'Agence Bukavu',
        code: 'BKV',
        country: 'RDC',
        status: 'active',
        syncStatus: 'synced',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await allocateInitialEndowment({
      targetAgent: {
        uid: AGENCY_ADMIN_GOMA.uid,
        displayName: AGENCY_ADMIN_GOMA.displayName,
        agencyId: 'ag-goma-1',
        agencyName: 'Agence Goma Centre',
      },
      currency: 'USD',
      initialPhysicalCash: 500,
      initialVirtualCredit: 1000,
      centralFundingSource: 'Coffre Central',
      reason: 'Dotation initiale agence Goma',
      actor: DG_USER,
    });

    const debt = await createDebtRecord(
      {
        category: 'client',
        debtorName: 'Client Débiteur',
        agencyId: 'ag-goma-1',
        agencyName: 'Agence Goma Centre',
        currency: 'USD',
        initialAmount: 300,
        reason: 'Avance encaissement',
        dueDate: now + 86_400_000,
      },
      AGENCY_ADMIN_GOMA,
    );

    const repaid = await recordDebtRepayment(debt.id, 120, 'Acompte reçu en cash', AGENCY_ADMIN_GOMA);
    expect(repaid.remainingAmount).toBe(180);
    expect(repaid.status).toBe('partiel');

    const trf = await initiateInterAgencyTransfer(
      {
        transferType: 'argent_physique',
        sourceAgencyId: 'ag-goma-1',
        sourceAgencyName: 'Agence Goma Centre',
        targetAgencyId: 'ag-bukavu-1',
        targetAgencyName: 'Agence Bukavu',
        amount: 400,
        currency: 'USD',
        reason: 'Rééquilibrage coffre',
      },
      AGENCY_ADMIN_GOMA,
    );

    // Admin d'agence ne peut pas valider un transfert (4 yeux Direction Générale)
    await expect(
      updateInterAgencyTransferStatus(trf.id, 'valide', AGENCY_ADMIN_GOMA),
    ).rejects.toThrow(/Direction Générale/i);

    const validatedTrf = await updateInterAgencyTransferStatus(trf.id, 'valide', DG_USER);
    expect(validatedTrf.status).toBe('valide');

    const receivedTrf = await updateInterAgencyTransferStatus(trf.id, 'recu', AGENCY_ADMIN_BUKAVU);
    expect(receivedTrf.status).toBe('recu');

    const statement = await buildAccountingStatementReport({
      startDate: now - 3600_000,
      endDate: Date.now() + 3600_000,
      user: DG_USER,
    });

    expect(statement.journalEntries.length).toBeGreaterThanOrEqual(3);
    expect(statement.receivablesAndTransfers.outstandingDebtsUSD).toBe(180);
    expect(statement.receivablesAndTransfers.completedTransfersCount).toBe(1);
    expect(statement.agencyBalances.length).toBe(2);
  });

  it('Phase 6 — Chaîne les journaux d’audit en SHA-256 et détecte toute falsification ou rupture', async () => {
    const log1 = await recordAuditLog({
      action: 'Connexion admin',
      category: 'auth',
      severity: 'info',
      details: 'Session ouverte avec succès.',
      actorName: SYS_ADMIN_USER.displayName,
      actorRole: SYS_ADMIN_USER.role,
      actorUid: SYS_ADMIN_USER.uid,
    });
    const log2 = await recordAuditLog({
      action: 'Modification seuil',
      category: 'security',
      severity: 'security',
      details: 'Seuil double validation ajusté.',
      actorName: DG_USER.displayName,
      actorRole: DG_USER.role,
      actorUid: DG_USER.uid,
    });

    expect(log1.previousHash).toBe('GENESIS');
    expect(log1.integrityHash).toMatch(/^[a-f0-9]{64}$/);
    expect(log2.previousHash).toBe(log1.integrityHash);
    expect(log2.integrityHash).toMatch(/^[a-f0-9]{64}$/);

    const logs = await getCombinedAuditLogs();
    const validCheck = await verifyAuditHashChain(logs);
    expect(validCheck.valid).toBe(true);
    expect(validCheck.chainedCount).toBe(2);
    expect(validCheck.brokenIds).toEqual([]);

    // Simulation de falsification manuelle sur log1
    const tampered = logs.map((l) =>
      l.id === log1.id ? { ...l, details: 'Texte falsifié' } : l,
    );
    const tamperedCheck = await verifyAuditHashChain(tampered);
    expect(tamperedCheck.valid).toBe(false);
    expect(tamperedCheck.brokenIds).toContain(log1.id);
  });

  it('Phase 7 — Vérifie la présence des règles Firestore cashSessions et auditLogs immuables', () => {
    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rules = fs.readFileSync(rulesPath, 'utf8');
    expect(rules).toContain('match /cashSessions/{sessionId}');
    expect(rules).toContain("request.auth.uid != resource.data.get('cashierUid', null)");
    expect(rules).toContain('match /auditLogs/{logId}');
    expect(rules).toContain('allow update, delete: if false;');
  });
});
