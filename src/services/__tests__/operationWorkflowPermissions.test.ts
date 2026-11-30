import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../lib/db';
import type { AppUser } from '../../types/auth';
import { ALL_OPERATION_PERMISSION_KEYS } from '../../types/operationPermissions';
import {
  confirmBordereauReception,
  createBordereau,
  recordBordereauPrint,
  transmitBordereau,
} from '../BordereauService';
import {
  hasOperationPermission,
  resolveEffectiveOperationPermissions,
  saveUserOperationPermissions,
} from '../OperationPermissionService';
import {
  cancelServiceOperation,
  computeUnifiedOperationStats,
  confirmFundsHandover,
  createServiceOperation,
  executeServiceOperation,
  flagOperationDispute,
  getUnifiedOperationsDataset,
  reconcileServiceOperation,
  recordCashReceptionAndCount,
  resolveOperationDispute,
  validateOrCloseServiceOperation,
} from '../ServiceOperationWorkflowService';

function makeUser(overrides: Partial<AppUser>): AppUser {
  const now = Date.now();
  return {
    uid: 'user-1',
    displayName: 'Agent Test',
    category: 'agent',
    role: 'agent',
    function: 'guichetier',
    agencyId: 'agence-goma',
    status: 'active',
    isApproved: true,
    permissions: ['billetage.access'],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('Module Opérations — Permissions granulaires & Workflows E2E', () => {
  beforeEach(async () => {
    localStorage.clear();
    await db.operations.clear();
    await db.bordereaux.clear();
    await db.syncQueue.clear();
    await db.financialTransactions.clear();
    await db.users.clear();
  });

  it('définit exactement les 17 permissions opérationnelles attendues', () => {
    expect(ALL_OPERATION_PERMISSION_KEYS).toHaveLength(17);
  });

  it("n'attribue JAMAIS automatiquement toutes les permissions à un Agent polyvalent", () => {
    const polyvalentAgent = makeUser({
      uid: 'agent-poly-1',
      displayName: 'Agent Polyvalent',
      function: 'chauffeur',
      multiServiceEnabled: true,
      serviceAssignments: [
        {
          id: 'sa-1',
          service: 'guichetier',
          type: 'permanent',
          status: 'approved',
          active: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        {
          id: 'sa-2',
          service: 'comptable',
          type: 'permanent',
          status: 'approved',
          active: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
      permissions: ['billetage.access'],
    });

    const effective = resolveEffectiveOperationPermissions(polyvalentAgent);
    expect(effective.size).toBe(0);
    expect(hasOperationPermission(polyvalentAgent, 'op.execute_deposit')).toBe(false);
    expect(hasOperationPermission(polyvalentAgent, 'op.reconcile')).toBe(false);
    expect(hasOperationPermission(polyvalentAgent, 'op.supervise_validate')).toBe(false);
  });

  it('applique strictement les permissions configurées par la hiérarchie', async () => {
    const dg = makeUser({
      uid: 'dg-1',
      displayName: 'Directeur Général',
      category: 'direction',
      role: 'directeur_general',
      agencyId: null,
      permissions: ['*'],
    });

    const agent = makeUser({
      uid: 'agent-custom-1',
      displayName: 'Guichetier Spécifique',
      function: 'guichetier',
      multiServiceEnabled: true,
    });

    await db.users.put({
      ...agent,
      email: 'agent@amani.cd',
      syncStatus: 'local',
    });

    const updatedPerms = await saveUserOperationPermissions({
      targetUid: agent.uid,
      existingPermissions: agent.permissions,
      selectedOperationPermissions: ['op.receive_cash', 'op.count_cash', 'op.view_transactions'],
      targetRole: agent.role,
      targetAgencyId: agent.agencyId,
      actor: dg,
    });

    const configuredAgent: AppUser = { ...agent, permissions: updatedPerms };

    expect(hasOperationPermission(configuredAgent, 'op.receive_cash')).toBe(true);
    expect(hasOperationPermission(configuredAgent, 'op.count_cash')).toBe(true);
    expect(hasOperationPermission(configuredAgent, 'op.view_transactions')).toBe(true);
    expect(hasOperationPermission(configuredAgent, 'op.execute_deposit')).toBe(false);
    expect(hasOperationPermission(configuredAgent, 'op.reconcile')).toBe(false);

    // Un autre agent ne peut pas configurer les permissions
    await expect(
      saveUserOperationPermissions({
        targetUid: agent.uid,
        existingPermissions: updatedPerms,
        selectedOperationPermissions: ['op.reconcile'],
        targetRole: agent.role,
        targetAgencyId: agent.agencyId,
        actor: agent,
      }),
    ).rejects.toThrow(/Accès refusé/i);
  });

  it('exécute le workflow complet Dépôt Physique avec chaîne de traçabilité multi-acteurs', async () => {
    const receptionniste = makeUser({
      uid: 'ag-rec',
      displayName: 'Réceptionniste Cash',
      permissions: ['op.custom_configured', 'op.receive_cash', 'op.count_cash'],
    });
    const executeur = makeUser({
      uid: 'ag-exec',
      displayName: 'Agent Virtuel',
      function: 'agent_virtuel',
      permissions: ['op.custom_configured', 'op.execute_deposit', 'op.confirm_handover'],
    });
    const comptable = makeUser({
      uid: 'ag-compta',
      displayName: 'Comptable Agence',
      function: 'comptable',
      permissions: [
        'op.custom_configured',
        'op.prepare_bordereau',
        'op.transmit_bordereau',
        'op.print_bordereaux',
        'op.reconcile',
      ],
    });
    const superviseur = makeUser({
      uid: 'admin-ag',
      displayName: "Admin d'Agence",
      category: 'administrateur_agence',
      role: 'administrateur_agence',
    });

    // 1. Prise en charge & réception/comptage initial
    const created = await createServiceOperation(
      {
        serviceCategory: 'depot_physique',
        agencyId: 'agence-goma',
        agencyName: 'Agence Goma Centre',
        requestedByName: 'Client Mukendi',
        operatorName: 'Vodacom M-Pesa',
        accountNumber: '0812345678',
        amountSent: 250,
        sentCurrency: 'USD',
        commissionAmount: 3.5,
        markCashReceived: true,
        markCashCounted: true,
        countedDenominationsSummary: '2x100$ + 1x50$',
      },
      receptionniste,
    );

    expect(created.operation.workflowState).toBe('recu_et_compte');
    expect(created.operation.receivedByName).toBe('Réceptionniste Cash');
    expect(created.operation.countedByName).toBe('Réceptionniste Cash');

    // Le réceptionniste ne peut PAS exécuter le dépôt sans op.execute_deposit
    await expect(
      executeServiceOperation(created.operation.id, { executionSucceeded: true }, receptionniste),
    ).rejects.toThrow(/Permission refusée/i);

    // 2. Exécution par l'agent habilité
    const executed = await executeServiceOperation(
      created.operation.id,
      {
        executionSucceeded: true,
        externalOperatorRef: 'MP-998877',
        proofType: 'sms_operateur',
        proofReference: 'SMS-MP-998877',
      },
      executeur,
    );

    expect(executed.operation.workflowState).toBe('executee');
    expect(executed.operation.executedByName).toBe('Agent Virtuel');
    expect(executed.operation.executionSucceeded).toBe(true);

    // 3. Confirmation remise des fonds
    const handed = await confirmFundsHandover(
      created.operation.id,
      { proofReference: 'RECU-001' },
      executeur,
    );
    expect(handed.workflowState).toBe('remise_confirmee');
    expect(handed.fundsHandedOverConfirmed).toBe(true);

    // 4. Bordereau (préparation, transmission, impression, réception)
    const brd = await createBordereau(
      {
        agencyId: 'agence-goma',
        agencyName: 'Agence Goma Centre',
        operationIds: [created.operation.id],
      },
      comptable,
    );
    expect(brd.totalAmountUSD).toBe(250);
    expect(brd.totalCommissionUSD).toBe(3.5);

    const brdTransmitted = await transmitBordereau(
      brd.id,
      { recipientName: "Admin d'Agence" },
      comptable,
    );
    expect(brdTransmitted.status).toBe('transmis');

    const brdPrinted = await recordBordereauPrint(brd.id, comptable);
    expect(brdPrinted.printedCount).toBe(1);

    const brdConfirmed = await confirmBordereauReception(brd.id, 'Conforme', superviseur);
    expect(brdConfirmed.status).toBe('recu_confirme');

    // 5. Rapprochement & Clôture
    const reconciled = await reconcileServiceOperation(
      created.operation.id,
      { reconciliationStatus: 'rapproche', notes: 'Correspond au SMS MP-998877' },
      comptable,
    );
    expect(reconciled.reconciliationStatus).toBe('rapproche');

    const closed = await validateOrCloseServiceOperation(
      created.operation.id,
      { notes: 'Clôture conforme' },
      superviseur,
    );
    expect(closed.workflowState).toBe('cloturee');
    expect(closed.validatedByName).toBe("Admin d'Agence");
    expect(closed.stepHistory?.length).toBeGreaterThanOrEqual(6);
  });

  it('supporte Retrait physique, Change virtuel, Change Cash, Litiges, Annulation et vue unifiée Transactions', async () => {
    const fullAdmin = makeUser({
      uid: 'dg-test',
      displayName: 'DG Test',
      category: 'direction',
      role: 'directeur_general',
      agencyId: 'agence-goma',
    });

    const retrait = await createServiceOperation(
      {
        serviceCategory: 'retrait_physique',
        agencyId: 'agence-goma',
        agencyName: 'Agence Goma',
        requestedByName: 'Abonné Bahati',
        operatorName: 'Airtel Money',
        accountNumber: '0991112233',
        amountSent: 100,
        sentCurrency: 'USD',
        commissionAmount: 2,
        executeNow: true,
        confirmHandoverNow: true,
      },
      fullAdmin,
    );
    expect(retrait.operation.workflowState).toBe('remise_confirmee');

    const chVirtuel = await createServiceOperation(
      {
        serviceCategory: 'change_virtuel',
        agencyId: 'agence-goma',
        agencyName: 'Agence Goma',
        requestedByName: 'Client Furaha',
        operatorName: 'Vodacom M-Pesa',
        targetOperatorName: 'Orange Money',
        amountSent: 50,
        sentCurrency: 'USD',
        amountReceived: 142500,
        receivedCurrency: 'CDF',
        exchangeRate: 2850,
        commissionAmount: 1,
        executeNow: true,
      },
      fullAdmin,
    );
    expect(chVirtuel.operation.workflowState).toBe('executee');
    expect(chVirtuel.operation.exchangeRate).toBe(2850);

    const chCash = await createServiceOperation(
      {
        serviceCategory: 'change_cash',
        agencyId: 'agence-goma',
        agencyName: 'Agence Goma',
        requestedByName: 'Client Amini',
        amountSent: 200,
        sentCurrency: 'USD',
        amountReceived: 570000,
        receivedCurrency: 'CDF',
        exchangeRate: 2850,
      },
      fullAdmin,
    );

    // Réception + Comptage ultérieur + Litige + Résolution
    await recordCashReceptionAndCount(
      chCash.operation.id,
      { markReceived: true, markCounted: true },
      fullAdmin,
    );
    const disputed = await flagOperationDispute(
      chCash.operation.id,
      'Billet douteux détecté au comptage',
      fullAdmin,
    );
    expect(disputed.workflowState).toBe('en_litige');

    const resolved = await resolveOperationDispute(
      chCash.operation.id,
      { resolutionNote: 'Billet remplacé par le client', targetState: 'cloturee' },
      fullAdmin,
    );
    expect(resolved.workflowState).toBe('cloturee');

    // Annulation contrôlée
    const cancelled = await cancelServiceOperation(
      chVirtuel.operation.id,
      'Erreur saisie réseau opérateur',
      fullAdmin,
    );
    expect(cancelled.workflowState).toBe('annulee');

    // Vérifier la lecture unifiée partagée avec Transactions (aucune duplication)
    const unifiedOps = await getUnifiedOperationsDataset(fullAdmin);
    expect(unifiedOps).toHaveLength(3);

    const stats = computeUnifiedOperationStats(unifiedOps);
    expect(stats.totalCount).toBe(3);
    expect(stats.closedCount).toBe(1); // chCash clôturée
    expect(stats.cancelledCount).toBe(1); // chVirtuel annulée
    expect(stats.totalVolumeUSD).toBe(300); // 100 + 200 (chVirtuel annulée exclue du volume)
    expect(stats.totalCommissionUSD).toBe(2);
  });
});
