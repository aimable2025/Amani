import type {
  CommissionChargeMode,
  ExchangeConsentSnapshot,
  ExchangeConsentStatus,
  ExchangeDeliveryStatus,
  ExchangeMechanismType,
  ExchangePaymentStatus,
  ExchangeRateSnapshot,
  ExchangeRelationType,
  ExchangeWorkflowStatus,
} from './exchange';

export type OperationType =
  | 'retrait'
  | 'depot'
  | 'transfert'
  | 'approvisionnement'
  | 'collecte'
  | 'paiement'
  | 'supervision'
  | 'mission'
  | 'maintenance'
  | 'autre';

export type OperationPriority =
  | 'maintenant'
  | 'tres_urgent'
  | 'urgent'
  | 'normal'
  | 'attendre';

export type OperationStatus =
  | 'cree'
  | 'envoye'
  | 'recu'
  | 'valide'
  | 'assigne'
  | 'en_cours'
  | 'termine'
  | 'rejete'
  | 'annule'
  | 'archive';

export type OperationSyncStatus =
  | 'local'
  | 'pending'
  | 'syncing'
  | 'synced'
  | 'error';

export type OperationAssignmentStatus =
  | 'propose'
  | 'acceptee'
  | 'refusee'
  | 'en_cours'
  | 'terminee'
  | 'annulee';

export type ServiceOperationCategory =
  | 'depot_physique'
  | 'retrait_physique'
  | 'change_virtuel'
  | 'achat_virtuel'
  | 'vente_virtuelle'
  | 'change_cash'
  | 'mission_interne';

export type ServiceWorkflowState =
  | 'en_attente'
  | 'recu_et_compte'
  | 'en_execution'
  | 'executee'
  | 'remise_confirmee'
  | 'cloturee'
  | 'en_litige'
  | 'annulee';

export type OperationProofType =
  | 'recu_caisse'
  | 'sms_operateur'
  | 'bordereau'
  | 'capture_transfert'
  | 'signature_client'
  | 'autre';

export type OperationReconciliationState =
  | 'non_rapproche'
  | 'rapproche'
  | 'ecart_signale';

export interface OperationStepEvent {
  id: string;
  step:
    | 'demande'
    | 'reception_cash'
    | 'comptage'
    | 'execution'
    | 'remise_fonds'
    | 'bordereau'
    | 'validation'
    | 'rapprochement'
    | 'litige'
    | 'resolution_litige'
    | 'consentement'
    | 'invalidation_consentement'
    | 'paiement_declare'
    | 'paiement_confirme'
    | 'modification_conditions'
    | 'annulation';
  label: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  timestamp: number;
  amount?: number;
  currency?: 'USD' | 'CDF';
  notes?: string;
}

export interface Operation {
  id: string;
  operationNumber: string;
  type: OperationType;
  serviceCategory?: ServiceOperationCategory;
  workflowState?: ServiceWorkflowState;
  title: string;
  description: string;
  priority: OperationPriority;
  status: OperationStatus;
  agencyId: string;
  agencyName: string;
  locationLabel?: string;
  assignedAgentIds: string[];
  assignedAgentNames: string[];
  clientUid?: string | null;
  createdBy: string;
  createdByName: string;
  createdByRole:
    | 'directeur_general'
    | 'administrateur_agence'
    | 'administrateur_systeme'
    | 'agent'
    | 'client'
    | 'abonne';
  createdAt: number;
  updatedAt: number;
  dueDate?: number;
  amount?: number;
  currency?: 'USD' | 'CDF';

  // Montants envoyés / reçus, commissions (%) & marge commerciale (CDF/USD)
  operationType?: ExchangeMechanismType | null;
  relationType?: ExchangeRelationType | null;
  amountSent?: number;
  sentCurrency?: 'USD' | 'CDF';
  amountReceived?: number;
  receivedCurrency?: 'USD' | 'CDF';
  sourceNetwork?: string | null;
  sourceCurrency?: 'USD' | 'CDF';
  destinationNetwork?: string | null;
  destinationCurrency?: 'USD' | 'CDF';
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
  /** Marge commerciale directe en CDF par USD (distincte de la commission %) */
  purchaseRate?: number | null;
  sellingRate?: number | null;
  unitMargin?: number | null;
  totalProfit?: number | null;
  marginOutcome?: 'benefice' | 'nul' | 'perte' | null;
  rateSnapshot?: ExchangeRateSnapshot | null;

  // Statuts explicites du cycle de change / achat-vente virtuel
  exchangeWorkflowStatus?: ExchangeWorkflowStatus | null;
  consentStatus?: ExchangeConsentStatus | null;
  consentSnapshot?: ExchangeConsentSnapshot | null;
  conditionsFingerprint?: string | null;
  paymentStatus?: ExchangePaymentStatus | null;
  paymentDeclaredAt?: number | null;
  paymentDeclaredByUid?: string | null;
  paymentDeclaredByName?: string | null;
  paymentDeclaredRef?: string | null;
  paymentConfirmedAt?: number | null;
  paymentConfirmedByUid?: string | null;
  paymentConfirmedByName?: string | null;
  paymentConfirmedRef?: string | null;
  deliveryStatus?: ExchangeDeliveryStatus | null;
  idempotencyKey?: string | null;
  confirmedAt?: number | null;
  assignedAgentId?: string | null;
  clientId?: string | null;

  // Réseaux & comptes utilisés
  operatorName?: string;
  internalNumberId?: string | null;
  internalPhoneNumber?: string | null;
  accountNumber?: string;
  targetOperatorName?: string | null;
  targetAccountNumber?: string | null;
  externalOperatorRef?: string | null;

  // Chaîne de traçabilité des intervenants (qui a demandé, reçu, compté, exécuté, remis, validé)
  requestedByUid?: string | null;
  requestedByName?: string | null;
  requestedByRole?: string | null;
  beneficiaryName?: string | null;
  beneficiaryPhone?: string | null;

  receivedByUid?: string | null;
  receivedByName?: string | null;
  receivedAt?: number | null;

  countedByUid?: string | null;
  countedByName?: string | null;
  countedAt?: number | null;
  countedDenominationsSummary?: string | null;

  executedByUid?: string | null;
  executedByName?: string | null;
  executedAt?: number | null;

  handedOverByUid?: string | null;
  handedOverByName?: string | null;
  handedOverAt?: number | null;

  validatedByUid?: string | null;
  validatedByName?: string | null;
  validatedAt?: number | null;

  cancelledByUid?: string | null;
  cancelledByName?: string | null;
  cancelledAt?: number | null;
  cancellationReason?: string | null;

  // Confirmation réelle & preuve
  executionSucceeded?: boolean;
  fundsHandedOverConfirmed?: boolean;
  fundsHandoverConfirmedByUid?: string | null;
  fundsHandoverConfirmedByName?: string | null;
  fundsHandoverConfirmedAt?: number | null;
  proofType?: OperationProofType | null;
  proofReference?: string | null;
  proofNotes?: string | null;
  proofDataUrl?: string | null;

  // Bordereaux, liaisons & rapprochement
  bordereauId?: string | null;
  bordereauNumber?: string | null;
  linkedFinancialTxId?: string | null;
  linkedSmsOperationId?: string | null;
  linkedClientOrderId?: string | null;
  reconciliationStatus?: OperationReconciliationState;
  reconciledByUid?: string | null;
  reconciledByName?: string | null;
  reconciledAt?: number | null;
  reconciliationNotes?: string | null;
  reconciliationDiscrepancy?: number | null;

  // Litiges & journal chronologique
  disputeStatus?: 'aucun' | 'ouvert' | 'resolu';
  disputeReason?: string | null;
  disputeFlaggedByUid?: string | null;
  disputeFlaggedByName?: string | null;
  disputeFlaggedAt?: number | null;
  disputeResolvedByUid?: string | null;
  disputeResolvedByName?: string | null;
  disputeResolvedAt?: number | null;
  disputeResolutionNote?: string | null;
  stepHistory?: OperationStepEvent[];

  comments?: string;
  completedAt?: number;
  closedAt?: number;
  syncStatus: OperationSyncStatus;
  lastSyncError?: string | null;
}

export type BordereauStatus =
  | 'prepare'
  | 'transmis'
  | 'recu_confirme'
  | 'litige'
  | 'annule';

export type BordereauType =
  | 'depot_physique'
  | 'retrait_physique'
  | 'change_virtuel'
  | 'achat_virtuel'
  | 'vente_virtuelle'
  | 'change_cash'
  | 'mixte';

export interface Bordereau {
  id: string;
  bordereauNumber: string;
  agencyId: string;
  agencyName: string;
  type: BordereauType;
  currency: 'USD' | 'CDF' | 'MIXTE';
  totalAmountUSD: number;
  totalAmountCDF: number;
  totalCommissionUSD: number;
  totalCommissionCDF: number;
  operationIds: string[];
  operationNumbers: string[];
  status: BordereauStatus;
  preparedByUid: string;
  preparedByName: string;
  preparedAt: number;
  transmittedByUid?: string | null;
  transmittedByName?: string | null;
  transmittedAt?: number | null;
  recipientUid?: string | null;
  recipientName?: string | null;
  recipientAgencyOrService?: string | null;
  receivedByUid?: string | null;
  receivedByName?: string | null;
  receivedAt?: number | null;
  printedCount: number;
  lastPrintedAt?: number | null;
  notes?: string | null;
  syncStatus: OperationSyncStatus;
  lastSyncError?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface OperationAssignment {
  id: string;
  operationId: string;
  operationNumber: string;
  agencyId: string;
  agentId: string;
  agentName: string;
  agentFunction?: string;
  assignedBy: string;
  assignedByName: string;
  status: OperationAssignmentStatus;
  acceptedAt?: number;
  startedAt?: number;
  completedAt?: number;
  progress: number;
  result?: string;
  comments?: string;
  createdAt: number;
  updatedAt: number;
  syncStatus: OperationSyncStatus;
}

export interface CreateOperationInput {
  type: OperationType;
  serviceCategory?: ServiceOperationCategory;
  title: string;
  description: string;
  priority: OperationPriority;
  agencyId: string;
  agencyName: string;
  assignedAgentIds: string[];
  assignedAgentNames: string[];
  createdBy: string;
  createdByName: string;
  dueDate?: number;
  amount?: number;
  currency?: 'USD' | 'CDF';
  operatorName?: string;
  accountNumber?: string;
  comments?: string;
}
