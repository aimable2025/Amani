export type ExchangeCurrency = 'USD' | 'CDF';

export type MobileMoneyNetwork =
  | 'Airtel Money'
  | 'Orange Money'
  | 'Vodacom M-Pesa'
  | 'Afrimoney'
  | 'Cash'
  | 'Autre';

/**
 * Trois mécanismes métier strictement distincts (+ Change Cash physique) :
 * - change_virtuel : échange de fonds entre comptes Mobile Money (même réseau/devises diff OU réseaux diff/même devise OU les deux) avec commission % optionnelle
 * - achat_virtuel  : le client remet une devise (cash ou virtuel) et reçoit des fonds virtuels (USD ou CDF) — taux de vente si client achète USD avec CDF, commission % optionnelle
 * - vente_virtuelle: le client remet une devise virtuelle à Ets AMANI et reçoit la contrepartie (USD ou CDF) — taux d'achat si client vend USD contre CDF, commission % optionnelle
 * - change_cash    : achat/vente ou change de devises physiques avec bénéfice direct sur le taux de change (marge commerciale CDF/USD)
 */
export type ExchangeMechanismType =
  | 'change_virtuel'
  | 'achat_virtuel'
  | 'vente_virtuelle'
  | 'change_cash';

export type ExchangeRelationType = 'agent_client' | 'agent_agent';

/**
 * Deux modes de prélèvement mutuellement exclusifs pour une commission en %.
 * Jamais appliqués simultanément.
 */
export type CommissionChargeMode = 'deduit_du_montant' | 'ajoute_a_payer';

/**
 * Statuts métier explicites du cycle de vie d'une opération de change / achat-vente virtuel.
 */
export type ExchangeWorkflowStatus =
  | 'brouillon'
  | 'en_attente_consentement'
  | 'acceptee_client'
  | 'en_attente_paiement'
  | 'paiement_declare'
  | 'paiement_confirme'
  | 'en_cours_execution'
  | 'montant_remis_credite'
  | 'terminee'
  | 'refusee'
  | 'annulee'
  | 'en_litige';

export type ExchangeConsentStatus =
  | 'non_requis'
  | 'en_attente'
  | 'accepte'
  | 'refuse'
  | 'invalide';

export type ExchangePaymentStatus =
  | 'en_attente'
  | 'declare'
  | 'confirme'
  | 'rejete';

export type ExchangeDeliveryStatus =
  | 'en_attente'
  | 'en_cours'
  | 'remis_credite'
  | 'echoue';

export type ExchangeRateScope = 'global' | 'agence';

export interface ExchangeRateHistoryEntry {
  version: number;
  purchaseRate: number;
  sellingRate: number;
  effectiveFrom: number;
  effectiveUntil: number | null;
  isActive: boolean;
  changedByUid: string;
  changedByName: string;
  changedAt: number;
  reason?: string;
}

/**
 * Taux de change USD <-> CDF publié par la Direction Générale (global ou spécifique à une agence).
 * Définitions obligatoires Ets AMANI :
 * - purchaseRate (Taux d'achat) : taux auquel Ets AMANI achète 1 USD auprès du client en lui remettant des CDF.
 * - sellingRate  (Taux de vente) : taux auquel Ets AMANI vend 1 USD au client contre des CDF.
 */
export interface ExchangeRateRecord {
  id: string;
  scope: ExchangeRateScope;
  agencyId: string | null;
  agencyName: string | null;
  baseCurrency: 'USD';
  quoteCurrency: 'CDF';
  purchaseRate: number;
  sellingRate: number;
  effectiveFrom: number;
  effectiveUntil: number | null;
  isActive: boolean;
  version: number;
  note?: string;
  publishedByUid: string;
  publishedByName: string;
  publishedByRole: string;
  history: ExchangeRateHistoryEntry[];
  syncStatus?: 'local' | 'pending' | 'synced' | 'error';
  createdAt: number;
  updatedAt: number;
}

/**
 * Instantané immuable du taux figé dans une opération lors de sa création/validation.
 * Toute modification future des taux DG ne modifie JAMAIS les opérations passées.
 */
export interface ExchangeRateSnapshot {
  rateId: string | null;
  scope: ExchangeRateScope | 'manuel';
  agencyId: string | null;
  agencyName: string | null;
  version: number | null;
  purchaseRate: number;
  sellingRate: number;
  appliedRate: number;
  appliedRateKind: 'achat' | 'vente' | 'aucun' | 'manuel';
  effectiveFrom: number | null;
  effectiveUntil: number | null;
  capturedAt: number;
  publishedByName?: string | null;
}

export interface ExchangeCommissionPolicy {
  id: string;
  scope: ExchangeRateScope;
  agencyId: string | null;
  agencyName: string | null;
  operationType: ExchangeMechanismType;
  relationType: ExchangeRelationType | 'tous';
  sourceNetwork: string | 'tous';
  destinationNetwork: string | 'tous';
  currency: ExchangeCurrency | 'tous';
  clientType?: 'client' | 'abonne' | 'agent' | 'tous';
  minAmount?: number;
  maxAmount?: number | null;
  allowedRates: number[];
  defaultRate: number;
  maxRate: number;
  allowZeroCommission: boolean;
  allowCustomRate: boolean;
  defaultChargeMode: CommissionChargeMode;
  minMarginCdf: number;
  maxMarginCdf: number | null;
  allowNegativeMargin: boolean;
  note?: string;
  updatedByUid: string;
  updatedByName: string;
  syncStatus?: 'local' | 'pending' | 'synced' | 'error';
  createdAt: number;
  updatedAt: number;
}

export interface ExchangeConsentSnapshot {
  status: ExchangeConsentStatus;
  conditionsFingerprint: string;
  amountSent: number;
  sourceCurrency: ExchangeCurrency;
  sourceNetwork: string;
  destinationCurrency: ExchangeCurrency;
  destinationNetwork: string;
  exchangeRate: number;
  commissionRate: number;
  commissionMode: CommissionChargeMode;
  commissionCurrency: ExchangeCurrency;
  commissionAmount: number;
  netAmount: number;
  amountToPay: number;
  amountToReceive: number;
  purchaseRate?: number | null;
  sellingRate?: number | null;
  unitMargin?: number | null;
  totalProfit?: number | null;
  decidedByUid?: string | null;
  decidedByName?: string | null;
  decidedAt?: number | null;
  reason?: string | null;
  invalidatedAt?: number | null;
  invalidatedByName?: string | null;
  invalidationReason?: string | null;
}

export interface ExchangeCalculationInput {
  mechanism: ExchangeMechanismType;
  relationType: ExchangeRelationType;
  sourceNetwork: string;
  sourceCurrency: ExchangeCurrency;
  destinationNetwork: string;
  destinationCurrency: ExchangeCurrency;
  amountSent: number;
  commissionRate: number;
  commissionMode: CommissionChargeMode;
  /**
   * Devise dans laquelle la commission est prélevée/exprimée.
   * Pour une conversion USD -> CDF, permet de choisir explicitement USD ou CDF sans mélanger les deux.
   */
  commissionCurrency?: ExchangeCurrency;
  /**
   * Taux d'achat et de vente USD/CDF (obligatoires si conversion ou calcul de marge).
   */
  purchaseRate?: number | null;
  sellingRate?: number | null;
  /**
   * Optionnel pour un achat/vente de devises : quel taux utiliser (par défaut déduit du sens :
   * client remet USD -> Ets AMANI achète USD -> purchaseRate ;
   * client remet CDF pour recevoir USD -> Ets AMANI vend USD -> sellingRate).
   */
  appliedRateOverride?: number | null;
  /**
   * Direction pour achat_virtuel / vente_virtuelle afin de distinguer explicitement
   * le taux d'achat du taux de vente quand les deux devises diffèrent.
   */
  applyUsdRateSide?: 'achat' | 'vente' | 'auto';
  /**
   * Montant USD de référence pour calcul de bénéfice sur marge commerciale (change_cash / devises).
   */
  marginReferenceUsdAmount?: number | null;
}

export interface ExchangeCalculationResult {
  mechanism: ExchangeMechanismType;
  relationType: ExchangeRelationType;
  sourceNetwork: string;
  sourceCurrency: ExchangeCurrency;
  destinationNetwork: string;
  destinationCurrency: ExchangeCurrency;
  isCrossCurrency: boolean;
  isSameNetwork: boolean;
  /** Montant de base saisi par l'opérateur (dans sourceCurrency). */
  amountSent: number;
  /** Taux effectif appliqué si conversion USD <-> CDF (1 si même devise). */
  exchangeRate: number;
  appliedRateKind: 'achat' | 'vente' | 'aucun' | 'manuel';
  /** Montant converti brut avant commission (dans destinationCurrency). */
  grossConvertedAmount: number;
  /** Commission en % (jamais confondue avec la marge commerciale). */
  commissionRate: number;
  commissionMode: CommissionChargeMode;
  commissionCurrency: ExchangeCurrency;
  /** Montant de la commission dans commissionCurrency. */
  commissionAmount: number;
  /** Montant net après déduction de la commission (dans destinationCurrency si commissionCurrency === destinationCurrency, sinon dans sourceCurrency). */
  netAmount: number;
  /** Montant total que le client/agent paye effectivement (dans sourceCurrency). */
  amountToPay: number;
  /** Montant final exact à recevoir (dans destinationCurrency). */
  amountToReceive: number;
  /** Équivalent commission en devise source (si commissionCurrency === sourceCurrency) ou null. */
  commissionInSourceCurrency: number | null;
  /** Équivalent commission en devise destination (si commissionCurrency === destinationCurrency) ou null. */
  commissionInDestinationCurrency: number | null;
  /** Marge commerciale directe en CDF par USD (distincte de la commission %). */
  purchaseRate: number | null;
  sellingRate: number | null;
  unitMarginCdfPerUsd: number | null;
  totalPurchaseCdf: number | null;
  totalSellingCdf: number | null;
  totalProfitCdf: number | null;
  marginOutcome: 'benefice' | 'nul' | 'perte' | null;
  /** Empreinte déterministe des conditions financières pour détection d'altération après consentement. */
  conditionsFingerprint: string;
  /** Avertissements métier (ex: perte commerciale, taux manquant). */
  warnings: string[];
}

export interface ExchangePolicyCheckResult {
  allowed: boolean;
  violations: string[];
  warnings: string[];
}

/**
 * Permissions granulaires complémentaires dédiées au module Change & Taux DG.
 * Séparées de ALL_OPERATION_PERMISSION_KEYS (17 clés historiques préservées).
 */
export const EXCHANGE_PERMISSION_KEYS = [
  'op.manage_exchange_rates',
  'op.custom_commission',
  'op.custom_margin',
  'op.confirm_payment',
] as const;

export type ExchangePermissionKey = (typeof EXCHANGE_PERMISSION_KEYS)[number];

export const EXCHANGE_PERMISSION_LABELS: Record<
  ExchangePermissionKey,
  { label: string; description: string }
> = {
  'op.manage_exchange_rates': {
    label: 'Gérer les taux & politiques de change',
    description:
      "Publier/modifier les taux d'achat et de vente USD/CDF et les plafonds de commissions (DG / Admin Système).",
  },
  'op.custom_commission': {
    label: 'Saisir une commission personnalisée',
    description:
      "Autorise la saisie d'un taux de commission (%) personnalisé dans les limites fixées par la Direction Générale.",
  },
  'op.custom_margin': {
    label: 'Appliquer une marge / taux personnalisé',
    description:
      "Autorise l'ajustement encadré du taux de change ou d'une marge commerciale exceptionnelle (dans les bornes DG).",
  },
  'op.confirm_payment': {
    label: 'Confirmer la réception du paiement',
    description:
      "Valide effectivement l'encaissement client (événement distinct de la déclaration client et de la remise des fonds).",
  },
};

export const DEFAULT_VIRTUAL_EXCHANGE_COMMISSION_RATES = [0, 1.3, 1.5, 2] as const;
export const DEFAULT_BUY_SELL_COMMISSION_RATES = [0, 1.3, 1.5, 2, 2.5, 3, 4] as const;

export const MOBILE_MONEY_NETWORKS: MobileMoneyNetwork[] = [
  'Airtel Money',
  'Orange Money',
  'Vodacom M-Pesa',
  'Afrimoney',
  'Cash',
  'Autre',
];

export const EXCHANGE_MECHANISM_LABELS: Record<
  ExchangeMechanismType,
  { label: string; shortLabel: string; description: string }
> = {
  change_virtuel: {
    label: 'Change virtuel (commission %)',
    shortLabel: 'Change virtuel',
    description:
      'Échange entre comptes Mobile Money (même réseau/devises diff. ou réseaux diff./même devise) avec commission éventuelle en %.',
  },
  achat_virtuel: {
    label: 'Achat virtuel (commission %)',
    shortLabel: 'Achat virtuel',
    description:
      'Le client remet une devise (cash ou virtuel) à Ets AMANI et reçoit des fonds virtuels sur son compte Mobile Money.',
  },
  vente_virtuelle: {
    label: 'Vente virtuelle (commission %)',
    shortLabel: 'Vente virtuelle',
    description:
      'Le client remet des fonds virtuels Mobile Money à Ets AMANI et reçoit la contrepartie prévue (cash ou autre compte).',
  },
  change_cash: {
    label: 'Change de devises (marge CDF/USD)',
    shortLabel: 'Change Cash / Devises',
    description:
      'Achat ou vente directe de devises avec bénéfice commercial exprimé en CDF par USD (taux de vente − taux d’achat).',
  },
};

export const EXCHANGE_WORKFLOW_STATUS_LABELS: Record<ExchangeWorkflowStatus, string> = {
  brouillon: 'Brouillon',
  en_attente_consentement: 'En attente de consentement client',
  acceptee_client: 'Acceptée par le client',
  en_attente_paiement: 'En attente de paiement',
  paiement_declare: 'Paiement déclaré (non confirmé)',
  paiement_confirme: 'Paiement confirmé',
  en_cours_execution: "En cours d'exécution",
  montant_remis_credite: 'Montant remis / crédité',
  terminee: 'Terminée (verrouillée)',
  refusee: 'Refusée par le client',
  annulee: 'Annulée',
  en_litige: 'En litige',
};

export const EXCHANGE_RELATION_LABELS: Record<ExchangeRelationType, string> = {
  agent_client: 'Agent ↔ Client',
  agent_agent: 'Agent ↔ Agent',
};

export const COMMISSION_CHARGE_MODE_LABELS: Record<CommissionChargeMode, string> = {
  deduit_du_montant: 'Déduite du montant envoyé',
  ajoute_a_payer: 'Ajoutée au montant à payer',
};
