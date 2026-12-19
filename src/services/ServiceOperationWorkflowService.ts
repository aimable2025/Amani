import { db } from '../lib/db';
import type { AppUser } from '../types/auth';
import type { FinancialOperator, FinancialTransaction } from '../types/financialSupervision';
import type {
  Operation,
  OperationProofType,
  OperationReconciliationState,
  OperationStepEvent,
  OperationType,
  ServiceOperationCategory,
  ServiceWorkflowState,
} from '../types/operation';
import type { OperationPermissionKey } from '../types/operationPermissions';
import type {
  CommissionChargeMode,
  ExchangeConsentSnapshot,
  ExchangeConsentStatus,
  ExchangeMechanismType,
  ExchangeRateSnapshot,
  ExchangeRelationType,
  ExchangeWorkflowStatus,
} from '../types/exchange';
import { recordAgentTransaction } from './AgentTransactionService';
import { assertAgencyIsOperational } from './AgencyDatabaseService';
import { recordAuditLog } from './AuditService';
import { computeConditionsFingerprint, calculateExchangeOperation } from './ExchangeCalculationService';
import { getFinancialThresholds } from './FinancialLedgerService';
import {
  assertOperationPermission,
  hasExchangePermission,
  hasOperationPermission,
  resolveEffectiveOperationPermissions,
} from './OperationPermissionService';

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function categoryCodePrefix(category: ServiceOperationCategory): string {
  switch (category) {
    case 'depot_physique':
      return 'DEP';
    case 'retrait_physique':
      return 'RET';
    case 'change_virtuel':
      return 'CHV';
    case 'achat_virtuel':
      return 'ACV';
    case 'vente_virtuelle':
      return 'VNV';
    case 'change_cash':
      return 'CHC';
    default:
      return 'OP';
  }
}

function generateServiceOperationNumber(category: ServiceOperationCategory): string {
  const now = new Date();
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate(),
  ).padStart(2, '0')}`;
  const time = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(
    2,
    '0',
  )}${String(now.getSeconds()).padStart(2, '0')}`;
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${categoryCodePrefix(category)}-${date}-${time}-${rand}`;
}

function mapCategoryToOperationType(category: ServiceOperationCategory): OperationType {
  switch (category) {
    case 'depot_physique':
      return 'depot';
    case 'retrait_physique':
      return 'retrait';
    case 'change_virtuel':
    case 'achat_virtuel':
    case 'vente_virtuelle':
    case 'change_cash':
      return 'transfert';
    default:
      return 'mission';
  }
}

export function getServiceCategoryLabel(category?: ServiceOperationCategory): string {
  switch (category) {
    case 'depot_physique':
      return 'Dépôt physique';
    case 'retrait_physique':
      return 'Retrait physique';
    case 'change_virtuel':
      return 'Change virtuel';
    case 'achat_virtuel':
      return 'Achat virtuel';
    case 'vente_virtuelle':
      return 'Vente virtuelle';
    case 'change_cash':
      return 'Change Cash';
    case 'mission_interne':
      return 'Mission interne';
    default:
      return 'Opération';
  }
}

export function getWorkflowStateLabel(state?: ServiceWorkflowState): string {
  switch (state) {
    case 'en_attente':
      return 'En attente';
    case 'recu_et_compte':
      return 'Reçu & compté';
    case 'en_execution':
      return 'En exécution';
    case 'executee':
      return 'Exécutée';
    case 'remise_confirmee':
      return 'Remise confirmée';
    case 'cloturee':
      return 'Clôturée';
    case 'en_litige':
      return 'En litige';
    case 'annulee':
      return 'Annulée';
    default:
      return 'En cours';
  }
}

async function enqueueOperationSync(
  entityId: string,
  operation: 'create' | 'update' | 'delete',
): Promise<void> {
  const now = Date.now();
  const existing = await db.syncQueue
    .where({ entity: 'operation', entityId })
    .first();

  if (existing?.id !== undefined) {
    await db.syncQueue.update(existing.id, {
      operation,
      status: 'pending',
      lastError: null,
      updatedAt: now,
    });
    return;
  }

  await db.syncQueue.add({
    entity: 'operation',
    entityId,
    operation,
    attempts: 0,
    lastError: null,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  });
}

function getRequiredExecutionPermission(category: ServiceOperationCategory): OperationPermissionKey {
  switch (category) {
    case 'depot_physique':
      return 'op.execute_deposit';
    case 'retrait_physique':
      return 'op.execute_withdrawal';
    case 'change_virtuel':
    case 'achat_virtuel':
    case 'vente_virtuelle':
      return 'op.execute_virtual_exchange';
    case 'change_cash':
      return 'op.execute_cash_exchange';
    default:
      return 'op.supervise_validate';
  }
}

function assertCanInitiateServiceOperation(
  actor: AppUser,
  category: ServiceOperationCategory,
): void {
  const execPerm = getRequiredExecutionPermission(category);
  const perms = resolveEffectiveOperationPermissions(actor);
  const canIntake =
    perms.has(execPerm) ||
    perms.has('op.supervise_validate') ||
    ((category === 'depot_physique' || category === 'change_cash') && perms.has('op.receive_cash'));

  if (!canIntake) {
    throw new Error(
      `Permission refusée : vous n'êtes pas habilité à initier une opération de type « ${getServiceCategoryLabel(
        category,
      )} ».`,
    );
  }
}

function appendStep(
  op: Operation,
  step: OperationStepEvent['step'],
  label: string,
  actor: AppUser,
  extra?: { amount?: number; currency?: 'USD' | 'CDF'; notes?: string },
): OperationStepEvent[] {
  const history = Array.isArray(op.stepHistory) ? [...op.stepHistory] : [];
  history.push({
    id: generateId('step'),
    step,
    label,
    actorUid: actor.uid,
    actorName: actor.displayName,
    actorRole: actor.role,
    timestamp: Date.now(),
    amount: extra?.amount,
    currency: extra?.currency,
    notes: extra?.notes,
  });
  return history;
}

export interface CreateServiceOperationInput {
  serviceCategory: Exclude<ServiceOperationCategory, 'mission_interne'>;
  title?: string;
  description?: string;
  agencyId: string;
  agencyName: string;
  locationLabel?: string;

  requestedByUid?: string | null;
  requestedByName: string;
  requestedByRole?: string;
  beneficiaryName?: string | null;
  beneficiaryPhone?: string | null;

  amountSent: number;
  sentCurrency: 'USD' | 'CDF';
  amountReceived?: number;
  receivedCurrency?: 'USD' | 'CDF';
  exchangeRate?: number | null;
  exchangeRateAppliedKind?: 'achat' | 'vente' | 'aucun' | 'manuel' | null;
  commissionRate?: number | null;
  commissionAmount?: number;
  commissionCurrency?: 'USD' | 'CDF';
  commissionMode?: CommissionChargeMode | null;
  feeMode?: 'cash_encaisse' | 'deduit_du_montant' | 'ajoute_a_payer' | 'exonere';
  netAmount?: number | null;
  amountToPay?: number | null;
  amountToReceive?: number | null;
  relationType?: ExchangeRelationType | null;
  purchaseRate?: number | null;
  sellingRate?: number | null;
  unitMargin?: number | null;
  totalProfit?: number | null;
  marginOutcome?: 'benefice' | 'nul' | 'perte' | null;
  rateSnapshot?: ExchangeRateSnapshot | null;
  requireClientConsent?: boolean;
  consentStatus?: ExchangeConsentStatus | null;
  conditionsFingerprint?: string | null;
  idempotencyKey?: string | null;

  operatorName?: string;
  internalNumberId?: string | null;
  internalPhoneNumber?: string | null;
  accountNumber?: string;
  targetOperatorName?: string | null;
  targetAccountNumber?: string | null;
  externalOperatorRef?: string | null;

  markCashReceived?: boolean;
  markCashCounted?: boolean;
  countedDenominationsSummary?: string | null;

  executeNow?: boolean;
  confirmHandoverNow?: boolean;
  recordInStockLedger?: boolean;
  strictStockCheck?: boolean;

  proofType?: OperationProofType | null;
  proofReference?: string | null;
  proofNotes?: string | null;
  proofDataUrl?: string | null;
  comments?: string;
  linkedClientOrderId?: string | null;
}

export interface ServiceOperationExecutionOutcome {
  operation: Operation;
  linkedTransaction?: FinancialTransaction | null;
  stockWarning?: string | null;
}

function mapCategoryToFinancialTxType(
  category: ServiceOperationCategory,
): 'depot_client' | 'retrait_client' | 'transaction_virtuelle' | 'change_devise' {
  switch (category) {
    case 'depot_physique':
      return 'depot_client';
    case 'retrait_physique':
      return 'retrait_client';
    case 'change_virtuel':
    case 'achat_virtuel':
    case 'vente_virtuelle':
    case 'change_cash':
      return 'change_devise';
    default:
      return 'transaction_virtuelle';
  }
}

function normalizeOperatorForLedger(opName?: string | null): FinancialOperator {
  const raw = (opName || '').trim().toLowerCase();
  if (raw.includes('vodacom') || raw.includes('mpesa') || raw.includes('m-pesa')) return 'vodacom';
  if (raw.includes('airtel')) return 'airtel';
  if (raw.includes('orange')) return 'orange';
  if (raw.includes('africell') || raw.includes('afrimoney')) return 'africell';
  return 'caisse_interne';
}

export async function createServiceOperation(
  input: CreateServiceOperationInput,
  actor: AppUser,
): Promise<ServiceOperationExecutionOutcome> {
  // Protection anti-doublon par idempotencyKey
  if (input.idempotencyKey) {
    const existingByKey = await db.operations
      .filter((op) => op.idempotencyKey === input.idempotencyKey)
      .first();
    if (existingByKey) {
      return { operation: existingByKey, linkedTransaction: null, stockWarning: null };
    }
  }

  assertCanInitiateServiceOperation(actor, input.serviceCategory);

  const amountSent = Number(input.amountSent);
  if (!Number.isFinite(amountSent) || amountSent <= 0) {
    throw new Error('Le montant envoyé / engagé doit être strictement positif.');
  }

  const amountReceived =
    input.amountReceived !== undefined && Number.isFinite(Number(input.amountReceived))
      ? Number(input.amountReceived)
      : amountSent;
  const receivedCurrency = input.receivedCurrency || input.sentCurrency;
  const commissionAmount = Math.max(0, Number(input.commissionAmount ?? 0));
  const commissionCurrency = input.commissionCurrency || input.sentCurrency;

  if (!input.agencyId || !input.agencyId.trim()) {
    throw new Error('Une agence d’exécution est obligatoire.');
  }
  await assertAgencyIsOperational(input.agencyId);
  if (!input.requestedByName || !input.requestedByName.trim()) {
    throw new Error('Le nom du demandeur / client est obligatoire.');
  }

  if (input.markCashReceived) {
    assertOperationPermission(actor, 'op.receive_cash');
  }
  if (input.markCashCounted) {
    assertOperationPermission(actor, 'op.count_cash');
  }

  const now = Date.now();
  const opNumber = generateServiceOperationNumber(input.serviceCategory);
  const categoryLabel = getServiceCategoryLabel(input.serviceCategory);

  let initialState: ServiceWorkflowState = 'en_attente';
  if (input.markCashReceived || input.markCashCounted) {
    initialState = 'recu_et_compte';
  }

  const stepHistory: OperationStepEvent[] = [
    {
      id: generateId('step'),
      step: 'demande',
      label: `${categoryLabel} demandé par ${input.requestedByName.trim()}`,
      actorUid: input.requestedByUid || actor.uid,
      actorName: input.requestedByName.trim(),
      actorRole: input.requestedByRole || 'client',
      timestamp: now,
      amount: amountSent,
      currency: input.sentCurrency,
      notes: input.description?.trim() || undefined,
    },
  ];

  if (input.markCashReceived) {
    stepHistory.push({
      id: generateId('step'),
      step: 'reception_cash',
      label: `Fonds physiques reçus par ${actor.displayName}`,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      timestamp: now,
      amount: amountSent,
      currency: input.sentCurrency,
    });
  }

  if (input.markCashCounted) {
    stepHistory.push({
      id: generateId('step'),
      step: 'comptage',
      label: `Fonds comptés par ${actor.displayName}`,
      actorUid: actor.uid,
      actorName: actor.displayName,
      actorRole: actor.role,
      timestamp: now,
      amount: amountSent,
      currency: input.sentCurrency,
      notes: input.countedDenominationsSummary || undefined,
    });
  }

  const createdRole: Operation['createdByRole'] =
    actor.role === 'administrateur_systeme' ||
    actor.role === 'directeur_general' ||
    actor.role === 'administrateur_agence' ||
    actor.role === 'agent'
      ? actor.role
      : 'agent';

  const operation: Operation = {
    id: generateId('operation'),
    operationNumber: opNumber,
    type: mapCategoryToOperationType(input.serviceCategory),
    serviceCategory: input.serviceCategory,
    workflowState: initialState,
    title:
      input.title?.trim() ||
      `${categoryLabel} · ${input.requestedByName.trim()}`,
    description:
      input.description?.trim() ||
      `${categoryLabel} (${amountSent} ${input.sentCurrency}${
        input.operatorName ? ` via ${input.operatorName}` : ''
      })`,
    priority: 'normal',
    status: initialState === 'recu_et_compte' ? 'en_cours' : 'cree',
    agencyId: input.agencyId.trim(),
    agencyName: input.agencyName.trim() || 'Agence',
    locationLabel: input.locationLabel?.trim() || input.agencyName.trim() || 'Guichet Agence',
    assignedAgentIds: [actor.uid],
    assignedAgentNames: [actor.displayName],
    clientUid: input.requestedByUid || null,
    createdBy: actor.uid,
    createdByName: actor.displayName,
    createdByRole: createdRole,
    createdAt: now,
    updatedAt: now,
    amount: amountSent,
    currency: input.sentCurrency,
    operationType:
      input.serviceCategory === 'change_virtuel' ||
      input.serviceCategory === 'achat_virtuel' ||
      input.serviceCategory === 'vente_virtuelle' ||
      input.serviceCategory === 'change_cash'
        ? input.serviceCategory
        : null,
    relationType: input.relationType ?? 'agent_client',
    amountSent,
    sentCurrency: input.sentCurrency,
    amountReceived,
    receivedCurrency,
    sourceNetwork: input.operatorName?.trim() || null,
    sourceCurrency: input.sentCurrency,
    destinationNetwork: input.targetOperatorName?.trim() || input.operatorName?.trim() || null,
    destinationCurrency: receivedCurrency,
    exchangeRate: input.exchangeRate ?? null,
    exchangeRateAppliedKind: input.exchangeRateAppliedKind ?? null,
    commissionRate: input.commissionRate ?? null,
    commissionAmount,
    commissionCurrency,
    commissionMode:
      input.commissionMode ??
      (input.feeMode === 'deduit_du_montant'
        ? 'deduit_du_montant'
        : input.feeMode === 'ajoute_a_payer'
          ? 'ajoute_a_payer'
          : null),
    feeMode: input.feeMode || 'cash_encaisse',
    netAmount: input.netAmount ?? amountSent,
    amountToPay: input.amountToPay ?? amountSent,
    amountToReceive: input.amountToReceive ?? amountReceived,
    purchaseRate: input.purchaseRate ?? null,
    sellingRate: input.sellingRate ?? null,
    unitMargin: input.unitMargin ?? null,
    totalProfit: input.totalProfit ?? null,
    marginOutcome: input.marginOutcome ?? null,
    rateSnapshot: input.rateSnapshot ?? null,
    exchangeWorkflowStatus: input.requireClientConsent
      ? 'en_attente_consentement'
      : input.markCashReceived || input.markCashCounted
        ? 'paiement_confirme'
        : 'brouillon',
    consentStatus: input.requireClientConsent ? 'en_attente' : input.consentStatus ?? 'non_requis',
    conditionsFingerprint:
      input.conditionsFingerprint ??
      (input.serviceCategory === 'change_virtuel' ||
      input.serviceCategory === 'achat_virtuel' ||
      input.serviceCategory === 'vente_virtuelle' ||
      input.serviceCategory === 'change_cash'
        ? computeConditionsFingerprint({
            mechanism: input.serviceCategory,
            relationType: input.relationType ?? 'agent_client',
            sourceNetwork: input.operatorName || 'Caisse',
            sourceCurrency: input.sentCurrency,
            destinationNetwork: input.targetOperatorName || input.operatorName || 'Caisse',
            destinationCurrency: receivedCurrency,
            amountSent,
            exchangeRate: input.exchangeRate ?? 1,
            commissionRate: input.commissionRate ?? 0,
            commissionMode: input.commissionMode ?? 'deduit_du_montant',
            commissionCurrency,
            commissionAmount,
            netAmount: input.netAmount ?? amountSent,
            amountToPay: input.amountToPay ?? amountSent,
            amountToReceive: input.amountToReceive ?? amountReceived,
            purchaseRate: input.purchaseRate ?? null,
            sellingRate: input.sellingRate ?? null,
            unitMargin: input.unitMargin ?? null,
            totalProfit: input.totalProfit ?? null,
          })
        : null),
    paymentStatus: input.markCashReceived ? 'confirme' : 'en_attente',
    paymentConfirmedAt: input.markCashReceived ? now : null,
    paymentConfirmedByUid: input.markCashReceived ? actor.uid : null,
    paymentConfirmedByName: input.markCashReceived ? actor.displayName : null,
    deliveryStatus: 'en_attente',
    idempotencyKey: input.idempotencyKey ?? null,
    assignedAgentId: actor.uid,
    clientId: input.requestedByUid || null,
    operatorName: input.operatorName?.trim() || undefined,
    internalNumberId: input.internalNumberId || null,
    internalPhoneNumber: input.internalPhoneNumber || null,
    accountNumber: input.accountNumber?.trim() || undefined,
    targetOperatorName: input.targetOperatorName?.trim() || null,
    targetAccountNumber: input.targetAccountNumber?.trim() || null,
    externalOperatorRef: input.externalOperatorRef?.trim() || null,

    requestedByUid: input.requestedByUid || actor.uid,
    requestedByName: input.requestedByName.trim(),
    requestedByRole: input.requestedByRole || actor.role,
    beneficiaryName: input.beneficiaryName?.trim() || input.requestedByName.trim(),
    beneficiaryPhone: input.beneficiaryPhone?.trim() || input.accountNumber?.trim() || null,

    receivedByUid: input.markCashReceived ? actor.uid : null,
    receivedByName: input.markCashReceived ? actor.displayName : null,
    receivedAt: input.markCashReceived ? now : null,

    countedByUid: input.markCashCounted ? actor.uid : null,
    countedByName: input.markCashCounted ? actor.displayName : null,
    countedAt: input.markCashCounted ? now : null,
    countedDenominationsSummary: input.countedDenominationsSummary?.trim() || null,

    executionSucceeded: false,
    fundsHandedOverConfirmed: false,

    proofType: input.proofType || null,
    proofReference: input.proofReference?.trim() || null,
    proofNotes: input.proofNotes?.trim() || null,
    proofDataUrl: input.proofDataUrl || null,

    linkedClientOrderId: input.linkedClientOrderId || null,
    reconciliationStatus: 'non_rapproche',
    disputeStatus: 'aucun',
    stepHistory,
    comments: input.comments?.trim() || undefined,
    syncStatus: 'pending',
    lastSyncError: null,
  };

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.put(operation);
    await enqueueOperationSync(operation.id, 'create');
  });

  await recordAuditLog({
    action: `Nouvelle opération ${categoryLabel}`,
    category: 'operations',
    severity: 'info',
    details: `${operation.operationNumber} initiée par ${actor.displayName} (${amountSent} ${input.sentCurrency}, commission ${commissionAmount} ${commissionCurrency}).`,
    actorName: actor.displayName,
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: operation.agencyId,
    agencyName: operation.agencyName,
  });

  if (input.executeNow) {
    return executeServiceOperation(
      operation.id,
      {
        executionSucceeded: true,
        externalOperatorRef: input.externalOperatorRef || undefined,
        proofType: input.proofType || undefined,
        proofReference: input.proofReference || undefined,
        proofNotes: input.proofNotes || undefined,
        proofDataUrl: input.proofDataUrl || undefined,
        serveCashNow:
          (input.serviceCategory === 'retrait_physique' ||
            input.serviceCategory === 'change_cash') &&
          hasOperationPermission(actor, 'op.serve_cash'),
        confirmHandoverNow: input.confirmHandoverNow,
        recordInStockLedger: input.recordInStockLedger,
        strictStockCheck: input.strictStockCheck,
      },
      actor,
    );
  }

  return { operation, linkedTransaction: null, stockWarning: null };
}

export async function recordCashReceptionAndCount(
  operationId: string,
  params: {
    markReceived?: boolean;
    markCounted?: boolean;
    countedDenominationsSummary?: string;
    notes?: string;
  },
  actor: AppUser,
): Promise<Operation> {
  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');
  if (op.workflowState === 'cloturee' || op.workflowState === 'annulee') {
    throw new Error('Impossible de modifier une opération déjà clôturée ou annulée.');
  }

  if (!params.markReceived && !params.markCounted) {
    throw new Error('Sélectionnez au moins la réception ou le comptage.');
  }
  if (params.markReceived) {
    assertOperationPermission(actor, 'op.receive_cash');
  }
  if (params.markCounted) {
    assertOperationPermission(actor, 'op.count_cash');
  }

  const now = Date.now();
  let nextHistory = Array.isArray(op.stepHistory) ? [...op.stepHistory] : [];
  const updates: Partial<Operation> = {
    updatedAt: now,
    syncStatus: 'pending',
  };

  if (params.markReceived) {
    updates.receivedByUid = actor.uid;
    updates.receivedByName = actor.displayName;
    updates.receivedAt = now;
    nextHistory = [
      ...nextHistory,
      {
        id: generateId('step'),
        step: 'reception_cash',
        label: `Argent reçu par ${actor.displayName}`,
        actorUid: actor.uid,
        actorName: actor.displayName,
        actorRole: actor.role,
        timestamp: now,
        amount: op.amountSent ?? op.amount,
        currency: op.sentCurrency ?? op.currency,
        notes: params.notes,
      },
    ];
  }

  if (params.markCounted) {
    updates.countedByUid = actor.uid;
    updates.countedByName = actor.displayName;
    updates.countedAt = now;
    if (params.countedDenominationsSummary !== undefined) {
      updates.countedDenominationsSummary = params.countedDenominationsSummary.trim() || null;
    }
    nextHistory = [
      ...nextHistory,
      {
        id: generateId('step'),
        step: 'comptage',
        label: `Argent compté par ${actor.displayName}`,
        actorUid: actor.uid,
        actorName: actor.displayName,
        actorRole: actor.role,
        timestamp: now,
        amount: op.amountSent ?? op.amount,
        currency: op.sentCurrency ?? op.currency,
        notes: params.countedDenominationsSummary || params.notes,
      },
    ];
  }

  if (!op.workflowState || op.workflowState === 'en_attente') {
    updates.workflowState = 'recu_et_compte';
    updates.status = 'en_cours';
  }
  updates.stepHistory = nextHistory;

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, updates);
    await enqueueOperationSync(operationId, 'update');
  });

  const updated = (await db.operations.get(operationId))!;
  await recordAuditLog({
    action: 'Réception / comptage fonds opération',
    category: 'operations',
    severity: 'info',
    details: `${op.operationNumber} : ${params.markReceived ? 'reçu ' : ''}${
      params.markCounted ? 'compté ' : ''
    }par ${actor.displayName}.`,
    actorName: actor.displayName,
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: op.agencyId,
    agencyName: op.agencyName,
  });
  return updated;
}

export async function executeServiceOperation(
  operationId: string,
  params: {
    executionSucceeded?: boolean;
    externalOperatorRef?: string;
    operatorName?: string;
    accountNumber?: string;
    proofType?: OperationProofType;
    proofReference?: string;
    proofNotes?: string;
    proofDataUrl?: string | null;
    serveCashNow?: boolean;
    confirmHandoverNow?: boolean;
    recordInStockLedger?: boolean;
    strictStockCheck?: boolean;
    notes?: string;
  },
  actor: AppUser,
): Promise<ServiceOperationExecutionOutcome> {
  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');
  if (op.workflowState === 'cloturee' || op.workflowState === 'annulee') {
    throw new Error('Cette opération est déjà clôturée ou annulée.');
  }

  const category = op.serviceCategory || 'depot_physique';
  assertOperationPermission(actor, getRequiredExecutionPermission(category));

  // Protection contre l'exécution sans consentement sur les opérations qui l'exigent
  if (op.consentStatus === 'en_attente' || op.consentStatus === 'invalide' || op.consentStatus === 'refuse') {
    throw new Error(
      op.consentStatus === 'invalide'
        ? 'Exécution bloquée : les conditions financières ont été modifiées après accord. Le client doit accepter les nouvelles conditions.'
        : op.consentStatus === 'refuse'
          ? 'Exécution bloquée : le client a refusé les conditions de cette opération.'
          : 'Exécution bloquée : en attente du consentement explicite du client avant traitement.',
    );
  }

  // Idempotence : éviter la double exécution
  if (op.executionSucceeded && op.workflowState && ['executee', 'remise_confirmee'].includes(op.workflowState)) {
    return { operation: op, linkedTransaction: null, stockWarning: null };
  }

  if (params.serveCashNow) {
    assertOperationPermission(actor, 'op.serve_cash');
  }
  if (params.confirmHandoverNow) {
    assertOperationPermission(actor, 'op.confirm_handover');
  }

  const now = Date.now();
  const succeeded = params.executionSucceeded !== false;
  let linkedTransaction: FinancialTransaction | null = null;
  let stockWarning: string | null = null;

  // Intégration optionnelle ou directe dans le Grand Livre Financier Agent (sans duplication de solde)
  if (
    succeeded &&
    params.recordInStockLedger &&
    !op.linkedFinancialTxId &&
    actor.role === 'agent' &&
    op.sentCurrency &&
    (op.amountSent || op.amount)
  ) {
    const txAmount = Number(op.amountSent || op.amount || 0);
    const sameCurrency = !op.receivedCurrency || op.receivedCurrency === op.sentCurrency;
    const isFxCategory =
      category === 'change_virtuel' ||
      category === 'achat_virtuel' ||
      category === 'vente_virtuelle' ||
      category === 'change_cash';
    const isFxDifferentCurrency = isFxCategory && !sameCurrency;
    const isVirtualSameCurrencyCrossNetwork =
      (category === 'change_virtuel' ||
        category === 'achat_virtuel' ||
        category === 'vente_virtuelle') &&
      sameCurrency &&
      Boolean(op.operatorName && op.targetOperatorName && op.operatorName !== op.targetOperatorName);

    if (
      txAmount > 0 &&
      (category === 'depot_physique' ||
        category === 'retrait_physique' ||
        isFxDifferentCurrency ||
        isVirtualSameCurrencyCrossNetwork)
    ) {
      try {
        const res = await recordAgentTransaction({
          transactionType: mapCategoryToFinancialTxType(category),
          operator: normalizeOperatorForLedger(params.operatorName || op.operatorName),
          internalNumberId: op.internalNumberId || null,
          internalPhoneNumber: op.internalPhoneNumber || null,
          externalOperatorRef: params.externalOperatorRef || op.externalOperatorRef || null,
          clientUid: op.clientUid || null,
          clientName: op.requestedByName || null,
          beneficiaryPhone: params.accountNumber || op.accountNumber || null,
          linkedClientOrderId: op.linkedClientOrderId || null,
          linkedOperationId: op.id,
          currency: op.sentCurrency,
          amount: txAmount,
          feeAmount: op.commissionAmount || 0,
          feeMode:
            op.feeMode === 'deduit_du_montant'
              ? 'inclus_montant'
              : op.feeMode === 'exonere'
                ? 'aucun'
                : 'cash_encaisse',
          commissionAmount: op.commissionAmount || 0,
          exchangeMechanism: isFxCategory ? category : null,
          sourceNetwork: op.sourceNetwork || op.operatorName || null,
          destinationNetwork: op.destinationNetwork || op.targetOperatorName || null,
          commissionRate: op.commissionRate ?? null,
          commissionMode: op.commissionMode ?? null,
          purchaseRate: op.purchaseRate ?? null,
          sellingRate: op.sellingRate ?? null,
          unitMargin: op.unitMargin ?? null,
          totalProfit: op.totalProfit ?? null,
          targetCurrency: isFxDifferentCurrency ? op.receivedCurrency! : null,
          targetAmount: isFxDifferentCurrency
            ? Number(op.amountToReceive ?? op.amountReceived ?? txAmount)
            : isVirtualSameCurrencyCrossNetwork
              ? Number(op.amountToReceive ?? op.amountReceived ?? txAmount)
              : null,
          exchangeRate: op.exchangeRate || null,
          fxExecutionChannel: isVirtualSameCurrencyCrossNetwork
            ? 'virtuel_contre_virtuel'
            : category === 'change_virtuel'
              ? 'virtuel_contre_cash'
              : category === 'achat_virtuel'
                ? 'cash_contre_virtuel'
                : category === 'vente_virtuelle'
                  ? 'virtuel_contre_cash'
                  : 'cash_contre_cash',
          notes: params.notes || op.description,
          agencyName: op.agencyName,
          idempotencyKey: `op-exec-${op.id}`,
          agent: actor,
        });
        linkedTransaction = res.transaction;
      } catch (err) {
        if (params.strictStockCheck) {
          throw err;
        }
        stockWarning =
          err instanceof Error
            ? err.message
            : 'Stock agent non imputé automatiquement (opération enregistrée sans mouvement de stock).';
      }
    }
  }

  let nextWorkflowState: ServiceWorkflowState = succeeded ? 'executee' : 'en_litige';
  let nextStatus: Operation['status'] = succeeded ? 'en_cours' : 'rejete';

  const updates: Partial<Operation> = {
    executedByUid: actor.uid,
    executedByName: actor.displayName,
    executedAt: now,
    executionSucceeded: succeeded,
    externalOperatorRef:
      params.externalOperatorRef?.trim() || op.externalOperatorRef || null,
    operatorName: params.operatorName?.trim() || op.operatorName,
    accountNumber: params.accountNumber?.trim() || op.accountNumber,
    proofType: params.proofType ?? op.proofType ?? null,
    proofReference: params.proofReference?.trim() || op.proofReference || null,
    proofNotes: params.proofNotes?.trim() || op.proofNotes || null,
    proofDataUrl:
      params.proofDataUrl !== undefined ? params.proofDataUrl : op.proofDataUrl ?? null,
    linkedFinancialTxId: linkedTransaction?.id || op.linkedFinancialTxId || null,
    updatedAt: now,
    syncStatus: 'pending',
  };

  let history = appendStep(
    op,
    'execution',
    succeeded
      ? `Transaction exécutée avec succès par ${actor.displayName}`
      : `Échec d'exécution signalé par ${actor.displayName}`,
    actor,
    {
      amount: op.amountSent ?? op.amount,
      currency: op.sentCurrency ?? op.currency,
      notes: params.proofReference || params.notes,
    },
  );

  if (params.serveCashNow && succeeded) {
    updates.handedOverByUid = actor.uid;
    updates.handedOverByName = actor.displayName;
    updates.handedOverAt = now;
  }

  if (params.confirmHandoverNow && succeeded) {
    updates.handedOverByUid = updates.handedOverByUid || actor.uid;
    updates.handedOverByName = updates.handedOverByName || actor.displayName;
    updates.handedOverAt = updates.handedOverAt || now;
    updates.fundsHandedOverConfirmed = true;
    updates.fundsHandoverConfirmedByUid = actor.uid;
    updates.fundsHandoverConfirmedByName = actor.displayName;
    updates.fundsHandoverConfirmedAt = now;
    nextWorkflowState = 'remise_confirmee';
    history = [
      ...history,
      {
        id: generateId('step'),
        step: 'remise_fonds',
        label: `Remise des fonds confirmée par ${actor.displayName}`,
        actorUid: actor.uid,
        actorName: actor.displayName,
        actorRole: actor.role,
        timestamp: now,
        amount: op.amountReceived ?? op.amountSent ?? op.amount,
        currency: op.receivedCurrency ?? op.sentCurrency ?? op.currency,
      },
    ];
  }

  if (!succeeded) {
    updates.disputeStatus = 'ouvert';
    updates.disputeReason = params.notes || 'Échec lors de l’exécution de l’opération';
    updates.disputeFlaggedByUid = actor.uid;
    updates.disputeFlaggedByName = actor.displayName;
    updates.disputeFlaggedAt = now;
  }

  updates.workflowState = nextWorkflowState;
  updates.status = nextStatus;
  updates.stepHistory = history;

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, updates);
    await enqueueOperationSync(operationId, 'update');
  });

  const updated = (await db.operations.get(operationId))!;
  await recordAuditLog({
    action: succeeded ? 'Exécution opération de service' : 'Échec exécution opération',
    category: 'operations',
    severity: succeeded ? 'info' : 'warning',
    details: `${op.operationNumber} (${getServiceCategoryLabel(category)}) exécutée par ${actor.displayName}${
      params.proofReference ? ` · Réf ${params.proofReference}` : ''
    }.`,
    actorName: actor.displayName,
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: op.agencyId,
    agencyName: op.agencyName,
  });

  return { operation: updated, linkedTransaction, stockWarning };
}

export async function confirmFundsHandover(
  operationId: string,
  params: {
    alsoServeCash?: boolean;
    proofType?: OperationProofType;
    proofReference?: string;
    proofNotes?: string;
    notes?: string;
  },
  actor: AppUser,
): Promise<Operation> {
  assertOperationPermission(actor, 'op.confirm_handover');
  if (params.alsoServeCash) {
    assertOperationPermission(actor, 'op.serve_cash');
  }

  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');
  if (op.workflowState === 'annulee') {
    throw new Error('Impossible de confirmer la remise sur une opération annulée.');
  }
  // Idempotence : éviter la double remise / double crédit
  if (op.fundsHandedOverConfirmed && op.deliveryStatus === 'remis_credite') {
    return op;
  }

  const now = Date.now();
  const nextHistory = appendStep(
    op,
    'remise_fonds',
    `Remise des fonds confirmée par ${actor.displayName}`,
    actor,
    {
      amount: op.amountReceived ?? op.amountSent ?? op.amount,
      currency: op.receivedCurrency ?? op.sentCurrency ?? op.currency,
      notes: params.proofReference || params.notes,
    },
  );

  const updates: Partial<Operation> = {
    handedOverByUid:
      params.alsoServeCash || !op.handedOverByUid ? actor.uid : op.handedOverByUid,
    handedOverByName:
      params.alsoServeCash || !op.handedOverByName ? actor.displayName : op.handedOverByName,
    handedOverAt: params.alsoServeCash || !op.handedOverAt ? now : op.handedOverAt,
    fundsHandedOverConfirmed: true,
    fundsHandoverConfirmedByUid: actor.uid,
    fundsHandoverConfirmedByName: actor.displayName,
    fundsHandoverConfirmedAt: now,
    deliveryStatus: 'remis_credite',
    exchangeWorkflowStatus:
      op.workflowState === 'cloturee' ? 'terminee' : 'montant_remis_credite',
    confirmedAt: op.confirmedAt || now,
    proofType: params.proofType ?? op.proofType ?? null,
    proofReference: params.proofReference?.trim() || op.proofReference || null,
    proofNotes: params.proofNotes?.trim() || op.proofNotes || null,
    workflowState:
      op.workflowState === 'cloturee' ? 'cloturee' : 'remise_confirmee',
    status: op.workflowState === 'cloturee' ? 'termine' : 'en_cours',
    stepHistory: nextHistory,
    updatedAt: now,
    syncStatus: 'pending',
  };

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, updates);
    await enqueueOperationSync(operationId, 'update');
  });

  return (await db.operations.get(operationId))!;
}

export async function validateOrCloseServiceOperation(
  operationId: string,
  params: { notes?: string },
  actor: AppUser,
): Promise<Operation> {
  assertOperationPermission(actor, 'op.supervise_validate');
  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');
  if (op.workflowState === 'annulee') {
    throw new Error('Une opération annulée ne peut pas être clôturée.');
  }

  // Principe des 4 yeux : l'exécutant opérationnel ne peut pas auto-clôturer son propre dossier
  const thresholds = getFinancialThresholds();
  const amount = Number(op.amountSent ?? op.amount ?? 0);
  const currency = op.sentCurrency ?? op.currency ?? 'USD';
  const exceedsDualThreshold =
    currency === 'USD'
      ? amount >= thresholds.dualValidationThresholdUsd
      : amount >= thresholds.dualValidationThresholdCdf;

  const isTopHierarchy =
    actor.role === 'directeur_general' || actor.role === 'administrateur_systeme';

  if (op.executedByUid && op.executedByUid === actor.uid) {
    if (actor.role === 'agent' || (exceedsDualThreshold && !isTopHierarchy)) {
      throw new Error(
        "Principe des 4 yeux : l'opérateur ayant exécuté cette opération ne peut pas la valider et la clôturer lui-même. Un autre superviseur habilité doit effectuer ce contrôle."
      );
    }
  }

  if (
    exceedsDualThreshold &&
    !op.proofReference &&
    !op.externalOperatorRef &&
    !params.notes?.trim() &&
    !isTopHierarchy
  ) {
    throw new Error(
      `Montant soumis au contrôle renforcé (${amount.toLocaleString('fr-FR')} ${currency}) : une référence justificative ou une note de contrôle est obligatoire avant clôture.`
    );
  }

  const now = Date.now();
  const nextHistory = appendStep(
    op,
    'validation',
    `Opération validée et clôturée par ${actor.displayName}`,
    actor,
    { notes: params.notes },
  );

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, {
      validatedByUid: actor.uid,
      validatedByName: actor.displayName,
      validatedAt: now,
      workflowState: 'cloturee',
      exchangeWorkflowStatus: 'terminee',
      status: 'termine',
      confirmedAt: op.confirmedAt || now,
      completedAt: op.completedAt || now,
      closedAt: now,
      stepHistory: nextHistory,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueOperationSync(operationId, 'update');
  });

  await recordAuditLog({
    action: 'Validation et clôture opération',
    category: 'operations',
    severity: 'info',
    details: `${op.operationNumber} clôturée par ${actor.displayName}.`,
    actorName: actor.displayName,
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: op.agencyId,
    agencyName: op.agencyName,
  });

  return (await db.operations.get(operationId))!;
}

export async function flagOperationDispute(
  operationId: string,
  reason: string,
  actor: AppUser,
): Promise<Operation> {
  const canFlag =
    hasOperationPermission(actor, 'op.view_transactions') ||
    hasOperationPermission(actor, 'op.supervise_validate') ||
    hasOperationPermission(actor, 'op.reconcile') ||
    hasOperationPermission(actor, 'op.confirm_handover');

  if (!canFlag) {
    throw new Error("Permission refusée pour signaler un litige sur cette opération.");
  }
  if (!reason || !reason.trim()) {
    throw new Error('Le motif du litige est obligatoire.');
  }

  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');

  const now = Date.now();
  const nextHistory = appendStep(
    op,
    'litige',
    `Litige signalé par ${actor.displayName} : ${reason.trim()}`,
    actor,
    { notes: reason.trim() },
  );

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, {
      workflowState: 'en_litige',
      disputeStatus: 'ouvert',
      disputeReason: reason.trim(),
      disputeFlaggedByUid: actor.uid,
      disputeFlaggedByName: actor.displayName,
      disputeFlaggedAt: now,
      stepHistory: nextHistory,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueOperationSync(operationId, 'update');
  });

  await recordAuditLog({
    action: 'Signalement litige opération',
    category: 'operations',
    severity: 'warning',
    details: `${op.operationNumber} placée en litige par ${actor.displayName} : ${reason.trim()}.`,
    actorName: actor.displayName,
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: op.agencyId,
    agencyName: op.agencyName,
  });

  return (await db.operations.get(operationId))!;
}

export async function resolveOperationDispute(
  operationId: string,
  params: {
    resolutionNote: string;
    targetState?: 'remise_confirmee' | 'cloturee' | 'annulee';
  },
  actor: AppUser,
): Promise<Operation> {
  if (
    !hasOperationPermission(actor, 'op.supervise_validate') &&
    !hasOperationPermission(actor, 'op.reconcile')
  ) {
    throw new Error(
      'Permission refusée : supervision ou rapprochement requis pour résoudre un litige.',
    );
  }
  if (!params.resolutionNote || !params.resolutionNote.trim()) {
    throw new Error('Une note de résolution est obligatoire.');
  }

  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');

  const now = Date.now();
  const targetState = params.targetState || 'cloturee';
  if (targetState === 'annulee') {
    assertOperationPermission(actor, 'op.cancel_operation');
  }

  const nextHistory = appendStep(
    op,
    'resolution_litige',
    `Litige résolu par ${actor.displayName} (${getWorkflowStateLabel(targetState)})`,
    actor,
    { notes: params.resolutionNote.trim() },
  );

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, {
      workflowState: targetState,
      status:
        targetState === 'cloturee'
          ? 'termine'
          : targetState === 'annulee'
            ? 'annule'
            : 'en_cours',
      disputeStatus: 'resolu',
      disputeResolvedByUid: actor.uid,
      disputeResolvedByName: actor.displayName,
      disputeResolvedAt: now,
      disputeResolutionNote: params.resolutionNote.trim(),
      ...(targetState === 'cloturee' ? { closedAt: now, completedAt: now } : {}),
      stepHistory: nextHistory,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueOperationSync(operationId, 'update');
  });

  return (await db.operations.get(operationId))!;
}

export async function cancelServiceOperation(
  operationId: string,
  reason: string,
  actor: AppUser,
): Promise<Operation> {
  assertOperationPermission(actor, 'op.cancel_operation');
  if (!reason || !reason.trim()) {
    throw new Error("Le motif d'annulation est obligatoire.");
  }

  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');

  const isTopHierarchy =
    actor.role === 'directeur_general' || actor.role === 'administrateur_systeme';
  if (op.workflowState === 'cloturee' && !isTopHierarchy) {
    throw new Error(
      'Règle de contrôle : une opération déjà clôturée ne peut être annulée que par le Directeur Général ou Administrateur Système.',
    );
  }
  if (
    op.executionSucceeded &&
    op.executedByUid === actor.uid &&
    !isTopHierarchy
  ) {
    throw new Error(
      "Principe des 4 yeux : l'exécutant ne peut pas annuler seul une transaction déjà exécutée. Faites appel à un superviseur."
    );
  }

  const now = Date.now();
  const nextHistory = appendStep(
    op,
    'annulation',
    `Opération annulée par ${actor.displayName} : ${reason.trim()}`,
    actor,
    { notes: reason.trim() },
  );

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, {
      workflowState: 'annulee',
      status: 'annule',
      cancelledByUid: actor.uid,
      cancelledByName: actor.displayName,
      cancelledAt: now,
      cancellationReason: reason.trim(),
      stepHistory: nextHistory,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueOperationSync(operationId, 'update');
  });

  await recordAuditLog({
    action: 'Annulation opération',
    category: 'operations',
    severity: 'warning',
    details: `${op.operationNumber} annulée par ${actor.displayName} — Motif : ${reason.trim()}.`,
    actorName: actor.displayName,
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: op.agencyId,
    agencyName: op.agencyName,
  });

  return (await db.operations.get(operationId))!;
}

export async function reconcileServiceOperation(
  operationId: string,
  params: {
    reconciliationStatus: OperationReconciliationState;
    linkedSmsOperationId?: string | null;
    discrepancyAmount?: number | null;
    notes?: string;
  },
  actor: AppUser,
): Promise<Operation> {
  assertOperationPermission(actor, 'op.reconcile');
  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');

  const now = Date.now();
  const nextHistory = appendStep(
    op,
    'rapprochement',
    `Rapprochement (${params.reconciliationStatus}) effectué par ${actor.displayName}`,
    actor,
    { notes: params.notes },
  );

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, {
      reconciliationStatus: params.reconciliationStatus,
      linkedSmsOperationId:
        params.linkedSmsOperationId !== undefined
          ? params.linkedSmsOperationId
          : op.linkedSmsOperationId || null,
      reconciliationDiscrepancy:
        params.discrepancyAmount !== undefined ? params.discrepancyAmount : 0,
      reconciledByUid: actor.uid,
      reconciledByName: actor.displayName,
      reconciledAt: now,
      reconciliationNotes: params.notes?.trim() || null,
      stepHistory: nextHistory,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueOperationSync(operationId, 'update');
  });

  await recordAuditLog({
    action: 'Rapprochement opération',
    category: 'finance',
    severity: params.reconciliationStatus === 'ecart_signale' ? 'warning' : 'info',
    details: `${op.operationNumber} rapprochée (${params.reconciliationStatus}) par ${actor.displayName}.`,
    actorName: actor.displayName,
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: op.agencyId,
    agencyName: op.agencyName,
  });

  return (await db.operations.get(operationId))!;
}

/**
 * Projection unifiée pour éviter toute duplication entre Opérations et Transactions :
 * Lit exclusivement la base locale unifiée (`db.operations`), et y agrège de manière dédupliquée
 * les anciennes transactions guichet (`db.financialTransactions`) n'ayant pas encore de `linkedOperationId`.
 */
export async function getUnifiedOperationsDataset(
  user: AppUser | null,
  filters?: {
    agencyId?: string | null;
    category?: ServiceOperationCategory | 'all';
    workflowState?: ServiceWorkflowState | 'all';
    searchQuery?: string;
    includeLegacyUnlinkedFinancialTx?: boolean;
  },
): Promise<Operation[]> {
  if (!user) return [];

  const isGlobalSupervisor =
    user.role === 'directeur_general' || user.role === 'administrateur_systeme';

  const allOps = await db.operations.orderBy('createdAt').reverse().toArray();
  const linkedTxIds = new Set<string>();
  const linkedOpIds = new Set<string>();

  allOps.forEach((op) => {
    linkedOpIds.add(op.id);
    if (op.linkedFinancialTxId) linkedTxIds.add(op.linkedFinancialTxId);
  });

  let combined: Operation[] = [...allOps];

  if (filters?.includeLegacyUnlinkedFinancialTx !== false) {
    try {
      const finTxs = await db.financialTransactions.orderBy('createdAt').reverse().toArray();
      for (const tx of finTxs) {
        if (linkedTxIds.has(tx.id)) continue;
        if (tx.linkedOperationId && linkedOpIds.has(tx.linkedOperationId)) continue;

        const inferredCategory: ServiceOperationCategory =
          tx.transactionType === 'retrait_client' || tx.transactionType === 'retrait_abonne'
            ? 'retrait_physique'
            : tx.transactionType === 'change_devise'
              ? tx.fxExecutionChannel === 'cash_contre_cash'
                ? 'change_cash'
                : 'change_virtuel'
              : tx.transactionType === 'transaction_virtuelle'
                ? 'change_virtuel'
                : 'depot_physique';

        const mappedOp: Operation = {
          id: `ftx-view-${tx.id}`,
          operationNumber: tx.reference || tx.id,
          type: mapCategoryToOperationType(inferredCategory),
          serviceCategory: inferredCategory,
          workflowState:
            tx.status === 'rejetee' || tx.status === 'contrepassee'
              ? 'annulee'
              : tx.status === 'en_conflit'
                ? 'en_litige'
                : tx.status === 'validee'
                  ? 'cloturee'
                  : 'executee',
          title: `${getServiceCategoryLabel(inferredCategory)} · ${tx.clientName || tx.agentName}`,
          description: tx.notes || `Transaction ${tx.transactionType} (${tx.operator})`,
          priority: 'normal',
          status:
            tx.status === 'rejetee' || tx.status === 'contrepassee'
              ? 'annule'
              : 'termine',
          agencyId: tx.agencyId || 'globale',
          agencyName: tx.agencyName || 'Agence',
          assignedAgentIds: [tx.agentId],
          assignedAgentNames: [tx.agentName],
          createdBy: tx.agentId,
          createdByName: tx.agentName,
          createdByRole: 'agent',
          createdAt: tx.createdAt,
          updatedAt: tx.updatedAt,
          amount: tx.amount,
          currency: tx.currency,
          amountSent: tx.amount,
          sentCurrency: tx.currency,
          amountReceived: tx.targetAmount ?? tx.amount,
          receivedCurrency: tx.targetCurrency ?? tx.currency,
          exchangeRate: tx.exchangeRate ?? null,
          commissionAmount: tx.commissionAmount || tx.feeAmount || 0,
          commissionCurrency: tx.currency,
          operatorName: tx.operator,
          internalNumberId: tx.internalNumberId ?? null,
          internalPhoneNumber: tx.internalPhoneNumber ?? null,
          accountNumber: tx.beneficiaryPhone || undefined,
          externalOperatorRef: tx.externalOperatorRef ?? null,
          requestedByUid: tx.clientUid || tx.agentId,
          requestedByName: tx.clientName || tx.agentName,
          requestedByRole: tx.clientUid ? 'client' : 'agent',
          executedByUid: tx.agentId,
          executedByName: tx.agentName,
          executedAt: tx.createdAt,
          executionSucceeded: tx.status !== 'rejetee' && tx.status !== 'contrepassee',
          fundsHandedOverConfirmed: tx.status === 'validee',
          linkedFinancialTxId: tx.id,
          linkedSmsOperationId: tx.linkedSmsOperationId ?? null,
          reconciliationStatus:
            tx.reconciliationStatus === 'rapprochee' ||
            tx.reconciliationStatus === 'validee_manuellement'
              ? 'rapproche'
              : tx.reconciliationStatus !== 'non_rapprochee'
                ? 'ecart_signale'
                : 'non_rapproche',
          syncStatus: tx.syncStatus === 'synced' ? 'synced' : 'pending',
        };
        combined.push(mappedOp);
      }
    } catch {
      // Table financialTransactions optionnelle dans certains tests isolés
    }
  }

  // Filtrage par visibilité agence/utilisateur
  const effectiveAgencyFilter =
    filters?.agencyId && filters.agencyId !== 'all'
      ? filters.agencyId
      : !isGlobalSupervisor && user.agencyId
        ? user.agencyId
        : null;

  if (effectiveAgencyFilter) {
    combined = combined.filter(
      (op) =>
        op.agencyId === effectiveAgencyFilter ||
        op.assignedAgentIds?.includes(user.uid) ||
        op.createdBy === user.uid ||
        op.executedByUid === user.uid,
    );
  }

  if (filters?.category && filters.category !== 'all') {
    combined = combined.filter(
      (op) => (op.serviceCategory || 'mission_interne') === filters.category,
    );
  }

  if (filters?.workflowState && filters.workflowState !== 'all') {
    combined = combined.filter((op) => op.workflowState === filters.workflowState);
  }

  if (filters?.searchQuery && filters.searchQuery.trim()) {
    const q = filters.searchQuery.trim().toLowerCase();
    combined = combined.filter(
      (op) =>
        op.operationNumber?.toLowerCase().includes(q) ||
        op.title?.toLowerCase().includes(q) ||
        op.description?.toLowerCase().includes(q) ||
        op.requestedByName?.toLowerCase().includes(q) ||
        op.executedByName?.toLowerCase().includes(q) ||
        op.operatorName?.toLowerCase().includes(q) ||
        op.accountNumber?.toLowerCase().includes(q) ||
        op.externalOperatorRef?.toLowerCase().includes(q) ||
        op.bordereauNumber?.toLowerCase().includes(q),
    );
  }

  return combined.sort((a, b) => b.createdAt - a.createdAt);
}

/* -------------------------------------------------------------------------- */
/* Transitions spécifiques Change virtuel / Achat-Vente virtuel / Consentement */
/* -------------------------------------------------------------------------- */

function buildConsentSnapshot(op: Operation): ExchangeConsentSnapshot {
  const sentCur = op.sentCurrency ?? op.currency ?? 'USD';
  const recvCur = op.receivedCurrency ?? sentCur;
  const commCur = op.commissionCurrency ?? sentCur;
  return {
    status: op.consentStatus ?? 'en_attente',
    conditionsFingerprint: op.conditionsFingerprint || '',
    amountSent: Number(op.amountSent ?? op.amount ?? 0),
    sourceCurrency: sentCur,
    sourceNetwork: op.sourceNetwork || op.operatorName || 'Caisse',
    destinationCurrency: recvCur,
    destinationNetwork: op.destinationNetwork || op.targetOperatorName || op.operatorName || 'Caisse',
    exchangeRate: Number(op.exchangeRate ?? 1),
    commissionRate: Number(op.commissionRate ?? 0),
    commissionMode: op.commissionMode ?? 'deduit_du_montant',
    commissionCurrency: commCur,
    commissionAmount: Number(op.commissionAmount ?? 0),
    netAmount: Number(op.netAmount ?? op.amountSent ?? op.amount ?? 0),
    amountToPay: Number(op.amountToPay ?? op.amountSent ?? op.amount ?? 0),
    amountToReceive: Number(op.amountToReceive ?? op.amountReceived ?? op.amountSent ?? 0),
    purchaseRate: op.purchaseRate ?? null,
    sellingRate: op.sellingRate ?? null,
    unitMargin: op.unitMargin ?? null,
    totalProfit: op.totalProfit ?? null,
  };
}

export async function recordClientConsentDecision(
  operationId: string,
  params: { decision: 'accepte' | 'refuse'; reason?: string },
  actor: AppUser,
): Promise<Operation> {
  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');
  if (op.workflowState === 'cloturee' || op.workflowState === 'annulee' || op.exchangeWorkflowStatus === 'terminee') {
    throw new Error('Impossible de modifier le consentement sur une opération terminée ou annulée.');
  }

  const isClientOwner = op.clientUid === actor.uid || op.requestedByUid === actor.uid;
  const isStaff =
    actor.role === 'agent' ||
    actor.role === 'administrateur_agence' ||
    actor.role === 'directeur_general' ||
    actor.role === 'administrateur_systeme';
  if (!isClientOwner && !isStaff) {
    throw new Error('Accès refusé : vous ne pouvez pas répondre à cette demande de consentement.');
  }

  const now = Date.now();
  const baseSnapshot = buildConsentSnapshot(op);
  const consentSnapshot: ExchangeConsentSnapshot = {
    ...baseSnapshot,
    status: params.decision,
    decidedByUid: actor.uid,
    decidedByName: actor.displayName,
    decidedAt: now,
    reason: params.reason?.trim() || null,
  };

  const nextExchangeStatus: ExchangeWorkflowStatus =
    params.decision === 'accepte' ? 'acceptee_client' : 'refusee';
  const nextHistory = appendStep(
    op,
    'consentement',
    params.decision === 'accepte'
      ? `Conditions acceptées par ${actor.displayName}`
      : `Conditions refusées par ${actor.displayName}`,
    actor,
    { notes: params.reason?.trim() || undefined },
  );

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, {
      consentStatus: params.decision,
      consentSnapshot,
      exchangeWorkflowStatus: nextExchangeStatus,
      workflowState: params.decision === 'refuse' ? 'annulee' : op.workflowState || 'en_attente',
      status: params.decision === 'refuse' ? 'rejete' : op.status,
      stepHistory: nextHistory,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueOperationSync(operationId, 'update');
  });

  await recordAuditLog({
    action: params.decision === 'accepte' ? 'Consentement client accepté' : 'Consentement client refusé',
    category: 'operations',
    severity: params.decision === 'accepte' ? 'info' : 'warning',
    details: `${op.operationNumber} : conditions ${params.decision === 'accepte' ? 'acceptées' : 'refusées'} par ${actor.displayName}.`,
    actorName: actor.displayName,
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: op.agencyId,
    agencyName: op.agencyName,
  }).catch(() => undefined);

  return (await db.operations.get(operationId))!;
}

/**
 * Révision contrôlée des conditions financières d'une opération ouverte.
 * Règle métier obligatoire : si un montant, taux, commission, mode ou marge change après
 * l'accord client, le consentement précédent est IMMÉDIATEMENT invalidé et une nouvelle
 * acceptation explicite est exigée avant toute exécution.
 */
export async function reviseExchangeConditions(
  operationId: string,
  updates: {
    amountSent?: number;
    commissionRate?: number;
    commissionMode?: CommissionChargeMode;
    commissionCurrency?: 'USD' | 'CDF';
    purchaseRate?: number | null;
    sellingRate?: number | null;
    appliedRateOverride?: number | null;
    reason?: string;
  },
  actor: AppUser,
): Promise<{ operation: Operation; consentInvalidated: boolean }> {
  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');
  if (op.workflowState === 'cloturee' || op.exchangeWorkflowStatus === 'terminee' || op.workflowState === 'annulee') {
    throw new Error(
      'Opération verrouillée : une opération terminée ou annulée ne peut plus être modifiée librement.',
    );
  }
  const cat = (op.operationType || op.serviceCategory || 'change_virtuel') as ExchangeMechanismType;
  assertOperationPermission(actor, getRequiredExecutionPermission(cat));

  const calc = calculateExchangeOperation({
    mechanism: cat,
    relationType: op.relationType || 'agent_client',
    sourceNetwork: op.sourceNetwork || op.operatorName || 'Caisse',
    sourceCurrency: op.sourceCurrency || op.sentCurrency || 'USD',
    destinationNetwork: op.destinationNetwork || op.targetOperatorName || op.operatorName || 'Caisse',
    destinationCurrency: op.destinationCurrency || op.receivedCurrency || op.sentCurrency || 'USD',
    amountSent: updates.amountSent ?? Number(op.amountSent ?? op.amount ?? 0),
    commissionRate: updates.commissionRate ?? Number(op.commissionRate ?? 0),
    commissionMode: updates.commissionMode ?? op.commissionMode ?? 'deduit_du_montant',
    commissionCurrency: updates.commissionCurrency ?? op.commissionCurrency,
    purchaseRate: updates.purchaseRate !== undefined ? updates.purchaseRate : op.purchaseRate,
    sellingRate: updates.sellingRate !== undefined ? updates.sellingRate : op.sellingRate,
    appliedRateOverride: updates.appliedRateOverride ?? null,
  });

  const previousFingerprint = op.conditionsFingerprint || null;
  const termsChanged = previousFingerprint !== calc.conditionsFingerprint;
  const hadConsent = op.consentStatus === 'accepte';
  const consentInvalidated = termsChanged && hadConsent;

  const now = Date.now();
  let nextHistory = appendStep(
    op,
    'modification_conditions',
    `Conditions financières modifiées par ${actor.displayName}`,
    actor,
    { notes: updates.reason?.trim() || undefined },
  );

  let nextConsentStatus: ExchangeConsentStatus = op.consentStatus ?? 'en_attente';
  let nextConsentSnapshot = op.consentSnapshot ?? null;
  let nextExchangeStatus: ExchangeWorkflowStatus = op.exchangeWorkflowStatus ?? 'en_attente_consentement';

  if (consentInvalidated) {
    nextConsentStatus = 'invalide';
    nextExchangeStatus = 'en_attente_consentement';
    nextConsentSnapshot = op.consentSnapshot
      ? {
          ...op.consentSnapshot,
          status: 'invalide',
          invalidatedAt: now,
          invalidatedByName: actor.displayName,
          invalidationReason:
            updates.reason?.trim() ||
            'Conditions financières modifiées après acceptation initiale du client.',
        }
      : null;
    nextHistory = appendStep(
      { ...op, stepHistory: nextHistory },
      'invalidation_consentement',
      'Consentement précédent invalidé — nouvelle acceptation client requise',
      actor,
      { notes: updates.reason?.trim() || undefined },
    );
  }

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, {
      amount: calc.amountSent,
      amountSent: calc.amountSent,
      amountReceived: calc.amountToReceive,
      exchangeRate: calc.exchangeRate,
      exchangeRateAppliedKind: calc.appliedRateKind,
      commissionRate: calc.commissionRate,
      commissionAmount: calc.commissionAmount,
      commissionCurrency: calc.commissionCurrency,
      commissionMode: calc.commissionMode,
      netAmount: calc.netAmount,
      amountToPay: calc.amountToPay,
      amountToReceive: calc.amountToReceive,
      purchaseRate: calc.purchaseRate,
      sellingRate: calc.sellingRate,
      unitMargin: calc.unitMarginCdfPerUsd,
      totalProfit: calc.totalProfitCdf,
      marginOutcome: calc.marginOutcome,
      conditionsFingerprint: calc.conditionsFingerprint,
      consentStatus: nextConsentStatus,
      consentSnapshot: nextConsentSnapshot,
      exchangeWorkflowStatus: nextExchangeStatus,
      stepHistory: nextHistory,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueOperationSync(operationId, 'update');
  });

  if (consentInvalidated) {
    await recordAuditLog({
      action: 'Consentement client invalidé',
      category: 'operations',
      severity: 'warning',
      details: `${op.operationNumber} : modification financière par ${actor.displayName}. Ancien accord invalidé, nouvelle validation requise.`,
      actorName: actor.displayName,
      actorRole: actor.role,
      actorUid: actor.uid,
      agencyId: op.agencyId,
      agencyName: op.agencyName,
    }).catch(() => undefined);
  }

  return { operation: (await db.operations.get(operationId))!, consentInvalidated };
}

/**
 * Déclaration de paiement par le client (NE CRÉDITE JAMAIS l'opération automatiquement).
 */
export async function declareClientPayment(
  operationId: string,
  params: { reference?: string; notes?: string },
  actor: AppUser,
): Promise<Operation> {
  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');
  if (op.workflowState === 'cloturee' || op.workflowState === 'annulee') {
    throw new Error('Opération déjà clôturée ou annulée.');
  }
  if (op.paymentStatus === 'confirme') {
    return op;
  }

  const now = Date.now();
  const nextHistory = appendStep(
    op,
    'paiement_declare',
    `Paiement déclaré par ${actor.displayName} (en attente de confirmation agent)`,
    actor,
    { notes: params.reference || params.notes },
  );

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, {
      paymentStatus: 'declare',
      paymentDeclaredAt: now,
      paymentDeclaredByUid: actor.uid,
      paymentDeclaredByName: actor.displayName,
      paymentDeclaredRef: params.reference?.trim() || null,
      exchangeWorkflowStatus: 'paiement_declare',
      stepHistory: nextHistory,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueOperationSync(operationId, 'update');
  });

  return (await db.operations.get(operationId))!;
}

/**
 * Confirmation réelle de la réception du paiement par un agent/superviseur habilité.
 * Événement strictement DISTINCT de la déclaration client et de la remise/crédit des fonds.
 */
export async function confirmPaymentReceived(
  operationId: string,
  params: { reference?: string; notes?: string },
  actor: AppUser,
): Promise<Operation> {
  const canConfirm =
    hasExchangePermission(actor, 'op.confirm_payment') ||
    hasOperationPermission(actor, 'op.receive_cash') ||
    hasOperationPermission(actor, 'op.supervise_validate');
  if (!canConfirm) {
    throw new Error('Permission refusée : vous ne pouvez pas confirmer la réception de paiement.');
  }

  const op = await db.operations.get(operationId);
  if (!op) throw new Error('Opération introuvable.');
  if (op.workflowState === 'cloturee' || op.workflowState === 'annulee') {
    throw new Error('Opération déjà clôturée ou annulée.');
  }
  // Idempotence : éviter la double confirmation de paiement
  if (op.paymentStatus === 'confirme') {
    return op;
  }

  const now = Date.now();
  const nextHistory = appendStep(
    op,
    'paiement_confirme',
    `Paiement effectivement confirmé par ${actor.displayName}`,
    actor,
    {
      amount: op.amountToPay ?? op.amountSent ?? op.amount,
      currency: op.sentCurrency ?? op.currency,
      notes: params.reference || params.notes,
    },
  );

  await db.transaction('rw', db.operations, db.syncQueue, async () => {
    await db.operations.update(operationId, {
      paymentStatus: 'confirme',
      paymentConfirmedAt: now,
      paymentConfirmedByUid: actor.uid,
      paymentConfirmedByName: actor.displayName,
      paymentConfirmedRef: params.reference?.trim() || op.paymentDeclaredRef || null,
      receivedByUid: op.receivedByUid || actor.uid,
      receivedByName: op.receivedByName || actor.displayName,
      receivedAt: op.receivedAt || now,
      exchangeWorkflowStatus: 'paiement_confirme',
      workflowState: op.workflowState === 'en_attente' ? 'recu_et_compte' : op.workflowState,
      stepHistory: nextHistory,
      updatedAt: now,
      syncStatus: 'pending',
    });
    await enqueueOperationSync(operationId, 'update');
  });

  return (await db.operations.get(operationId))!;
}

export interface UnifiedOperationStats {
  totalCount: number;
  serviceOperationsCount: number;
  closedCount: number;
  executedCount: number;
  pendingCount: number;
  disputeCount: number;
  cancelledCount: number;
  reconciledCount: number;
  totalVolumeUSD: number;
  totalVolumeCDF: number;
  totalCommissionUSD: number;
  totalCommissionCDF: number;
  /** Bénéfice commercial direct en CDF (issu de la marge CDF/USD, distinct des commissions %) */
  totalProfitCDF: number;
  byCategory: Record<ServiceOperationCategory, number>;
}

export function computeUnifiedOperationStats(ops: Operation[]): UnifiedOperationStats {
  const byCategory: Record<ServiceOperationCategory, number> = {
    depot_physique: 0,
    retrait_physique: 0,
    change_virtuel: 0,
    achat_virtuel: 0,
    vente_virtuelle: 0,
    change_cash: 0,
    mission_interne: 0,
  };

  let serviceOperationsCount = 0;
  let closedCount = 0;
  let executedCount = 0;
  let pendingCount = 0;
  let disputeCount = 0;
  let cancelledCount = 0;
  let reconciledCount = 0;
  let totalVolumeUSD = 0;
  let totalVolumeCDF = 0;
  let totalCommissionUSD = 0;
  let totalCommissionCDF = 0;
  let totalProfitCDF = 0;

  for (const op of ops) {
    const cat = op.serviceCategory || 'mission_interne';
    byCategory[cat] = (byCategory[cat] || 0) + 1;
    if (cat !== 'mission_interne') {
      serviceOperationsCount += 1;
    }

    const wf = op.workflowState;
    if (wf === 'cloturee' || op.status === 'termine') {
      closedCount += 1;
    } else if (wf === 'executee' || wf === 'remise_confirmee') {
      executedCount += 1;
    } else if (wf === 'en_litige' || op.disputeStatus === 'ouvert') {
      disputeCount += 1;
    } else if (wf === 'annulee' || op.status === 'annule') {
      cancelledCount += 1;
    } else {
      pendingCount += 1;
    }

    if (op.reconciliationStatus === 'rapproche') {
      reconciledCount += 1;
    }

    if (wf !== 'annulee' && op.status !== 'annule') {
      const amt = Number(op.amountSent ?? op.amount ?? 0);
      const cur = op.sentCurrency ?? op.currency;
      if (amt > 0) {
        if (cur === 'USD') totalVolumeUSD += amt;
        else if (cur === 'CDF') totalVolumeCDF += amt;
      }
      const comm = Number(op.commissionAmount ?? 0);
      const commCur = op.commissionCurrency ?? cur;
      if (comm > 0) {
        if (commCur === 'USD') totalCommissionUSD += comm;
        else if (commCur === 'CDF') totalCommissionCDF += comm;
      }
      if (op.totalProfit != null && Number.isFinite(Number(op.totalProfit))) {
        totalProfitCDF += Number(op.totalProfit);
      }
    }
  }

  return {
    totalCount: ops.length,
    serviceOperationsCount,
    closedCount,
    executedCount,
    pendingCount,
    disputeCount,
    cancelledCount,
    reconciledCount,
    totalVolumeUSD,
    totalVolumeCDF,
    totalCommissionUSD,
    totalCommissionCDF,
    totalProfitCDF,
    byCategory,
  };
}
