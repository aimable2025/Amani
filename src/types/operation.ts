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

  // Montants envoyés / reçus & commissions
  amountSent?: number;
  sentCurrency?: 'USD' | 'CDF';
  amountReceived?: number;
  receivedCurrency?: 'USD' | 'CDF';
  exchangeRate?: number | null;
  commissionAmount?: number;
  commissionCurrency?: 'USD' | 'CDF';
  feeMode?: 'cash_encaisse' | 'deduit_du_montant' | 'exonere';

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
