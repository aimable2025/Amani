import { describe, expect, it } from 'vitest';
import type { LocalCashSession } from '../../lib/db';
import type { AppUser } from '../../types/auth';
import { DEFAULT_FINANCIAL_THRESHOLDS } from '../../types/financialSupervision';
import type { Bordereau, Operation } from '../../types/operation';
import {
  evaluateBordereauControlState,
  evaluateCashSessionControlState,
  evaluateOperationControlState,
} from '../internalControlVisuals';

function makeUser(overrides: Partial<AppUser>): AppUser {
  return {
    uid: 'user-1',
    email: 'user@etsamani.cd',
    displayName: 'Agent Test',
    role: 'agent',
    category: 'agent',
    permissions: [],
    status: 'active',
    isApproved: true,
    agencyId: 'ag-gombe',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeOperation(overrides: Partial<Operation> = {}): Operation {
  return {
    id: 'op-1',
    operationNumber: 'OP-2026-0001',
    agencyId: 'ag-gombe',
    agencyName: 'Agence Gombe',
    type: 'depot',
    serviceCategory: 'depot_physique',
    workflowState: 'en_attente',
    title: 'Dépôt Client',
    description: 'Dépôt espèces',
    priority: 'normal',
    assignedAgentIds: ['agent-1'],
    assignedAgentNames: ['Agent Guichet'],
    createdBy: 'agent-1',
    createdByName: 'Agent Guichet',
    createdByRole: 'agent',
    requestedByName: 'Client Amani',
    status: 'en_cours',
    amount: 500,
    amountSent: 500,
    sentCurrency: 'USD',
    currency: 'USD',
    createdAt: 1000,
    updatedAt: 1000,
    syncStatus: 'synced',
    ...overrides,
  };
}

function makeCashSession(overrides: Partial<LocalCashSession> = {}): LocalCashSession {
  return {
    id: 'cs-1',
    reference: 'CS-2026-001',
    agencyId: 'ag-gombe',
    agencyName: 'Agence Gombe',
    cashierUid: 'cashier-1',
    cashierName: 'Caissier Gombe',
    currency: 'USD',
    openingBalance: 1000,
    expectedClosingBalance: 1500,
    countedClosingBalance: null,
    varianceAmount: null,
    status: 'ouverte',
    openedAt: 1000,
    createdAt: 1000,
    updatedAt: 1000,
    syncStatus: 'synced',
    ...overrides,
  };
}

function makeBordereau(overrides: Partial<Bordereau> = {}): Bordereau {
  return {
    id: 'brd-1',
    bordereauNumber: 'BRD-2026-001',
    agencyId: 'ag-gombe',
    agencyName: 'Agence Gombe',
    type: 'depot_physique',
    currency: 'USD',
    operationIds: ['op-1'],
    operationNumbers: ['OP-2026-0001'],
    totalAmountUSD: 500,
    totalAmountCDF: 0,
    totalCommissionUSD: 0,
    totalCommissionCDF: 0,
    preparedByUid: 'agent-1',
    preparedByName: 'Agent Guichet',
    preparedAt: 1000,
    printedCount: 0,
    status: 'prepare',
    createdAt: 1000,
    updatedAt: 1000,
    syncStatus: 'synced',
    ...overrides,
  };
}

describe('internalControlVisuals', () => {
  it('detecte le blocage 4 yeux quand lexecutant agent tente de clôturer sa propre opération', () => {
    const executor = makeUser({ uid: 'agent-exec', role: 'agent' });
    const op = makeOperation({
      workflowState: 'remise_confirmee',
      executedByUid: 'agent-exec',
      executedByName: 'Agent Exec',
      executionSucceeded: true,
      fundsHandedOverConfirmed: true,
    });

    const evalSelf = evaluateOperationControlState(op, executor, DEFAULT_FINANCIAL_THRESHOLDS);
    expect(evalSelf.fourEyesBlockedForValidation).toBe(true);
    expect(evalSelf.fourEyesValidationReason).toContain('4 yeux');
    expect(evalSelf.severity).toBe('amber');
    expect(evalSelf.steps.map((s) => s.status)).toEqual(['done', 'done', 'done', 'done', 'current']);

    const otherSupervisor = makeUser({ uid: 'admin-ag', role: 'administrateur_agence' });
    const evalOther = evaluateOperationControlState(op, otherSupervisor, DEFAULT_FINANCIAL_THRESHOLDS);
    expect(evalOther.fourEyesBlockedForValidation).toBe(false);
    expect(evalOther.nextActorLabel).toContain('Validation et clôture officielle');
  });

  it('signale un justificatif manquant au-dessus du seuil de double validation', () => {
    const adminAg = makeUser({ uid: 'admin-ag', role: 'administrateur_agence' });
    const highOp = makeOperation({
      workflowState: 'remise_confirmee',
      executedByUid: 'agent-exec',
      executionSucceeded: true,
      fundsHandedOverConfirmed: true,
      amountSent: 3000,
      amount: 3000,
      sentCurrency: 'USD',
      proofReference: null,
      externalOperatorRef: null,
    });

    const evalRes = evaluateOperationControlState(highOp, adminAg, DEFAULT_FINANCIAL_THRESHOLDS);
    expect(evalRes.exceedsDualThreshold).toBe(true);
    expect(evalRes.proofRequiredForValidation).toBe(true);
    expect(evalRes.proofValidationReason).toContain('Seuil de contrôle renforcé');
  });

  it('attribue émeraude aux opérations clôturées synchronisées et rose aux litiges', () => {
    const closedOp = makeOperation({
      workflowState: 'cloturee',
      status: 'termine',
      syncStatus: 'synced',
    });
    expect(evaluateOperationControlState(closedOp).severity).toBe('emerald');

    const pendingSyncClosed = makeOperation({
      workflowState: 'cloturee',
      status: 'termine',
      syncStatus: 'pending',
    });
    expect(evaluateOperationControlState(pendingSyncClosed).severity).toBe('amber');
    expect(evaluateOperationControlState(pendingSyncClosed).offlinePending).toBe(true);

    const disputeOp = makeOperation({
      workflowState: 'en_litige',
      disputeReason: 'Montant SMS manquant',
    });
    const disputeEval = evaluateOperationControlState(disputeOp);
    expect(disputeEval.severity).toBe('rose');
    expect(disputeEval.disputeOrVarianceAlert).toContain('Montant SMS manquant');
  });

  it('évalue la frise 4 jalons et le blocage 4 yeux des sessions de caisse', () => {
    const cashier = makeUser({ uid: 'cashier-1', role: 'agent' });
    const supervisor = makeUser({ uid: 'sup-1', role: 'administrateur_agence' });

    const openSession = makeCashSession({ status: 'ouverte' });
    expect(evaluateCashSessionControlState(openSession, cashier).severity).toBe('institutional');

    const waitingSession = makeCashSession({
      status: 'fermee_en_attente',
      countedClosingBalance: 1500,
      varianceAmount: 0,
    });
    const evalCashier = evaluateCashSessionControlState(waitingSession, cashier);
    expect(evalCashier.fourEyesBlocked).toBe(true);
    expect(evalCashier.severity).toBe('amber');

    const evalSup = evaluateCashSessionControlState(waitingSession, supervisor);
    expect(evalSup.fourEyesBlocked).toBe(false);
    expect(evalSup.nextActorLabel).toContain('scellement officiel');

    const varianceSession = makeCashSession({
      status: 'ecart_signale',
      countedClosingBalance: 1450,
      varianceAmount: -50,
    });
    const evalVar = evaluateCashSessionControlState(varianceSession, supervisor);
    expect(evalVar.severity).toBe('rose');
    expect(evalVar.hasVariance).toBe(true);
  });

  it('évalue les 3 jalons des bordereaux', () => {
    const prep = evaluateBordereauControlState(makeBordereau({ status: 'prepare' }));
    expect(prep.severity).toBe('amber');
    expect(prep.steps.map((s) => s.status)).toEqual(['done', 'current', 'pending']);

    const confirmed = evaluateBordereauControlState(
      makeBordereau({ status: 'recu_confirme', receivedByName: 'Admin Agence' }),
    );
    expect(confirmed.severity).toBe('emerald');
    expect(confirmed.steps.map((s) => s.status)).toEqual(['done', 'done', 'done']);
  });
});
