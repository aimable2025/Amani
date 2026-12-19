import {
  CATEGORY_TO_PROFILE,
  REPORT_FORM_CONFIGURATIONS,
  getReportFormConfig,
  getSectionsVisibilitySummary,
  getVisibleMetricCards,
  isCategoryFieldVisible,
  isCategoryFieldVisibleForContext,
  isSectionVisible,
  mapFunctionToReportCategory,
  resolveReportConfigForUser,
  resolveReportUserProfile,
  validateReportAgainstConfig,
  type ActivityTemplate,
  type QuantitativeIndicatorTemplate,
  type ReportFormConfiguration,
  type ReportFormSectionKey,
  type ReportFormSectionRule,
  type ReportUserProfile,
} from '../config/reportFormConfig';
import type { UserFunction, UserRole } from '../types/auth';
import type {
  AgentCategorySpecificData,
  AgentReportCategory,
  ReportFormMode,
  ReportPriority,
  ReportType,
} from '../types/report';

export type {
  ActivityTemplate,
  QuantitativeIndicatorTemplate,
  ReportFormConfiguration,
  ReportFormSectionKey,
  ReportFormSectionRule,
  ReportUserProfile,
};

export {
  CATEGORY_TO_PROFILE,
  REPORT_FORM_CONFIGURATIONS,
  getReportFormConfig,
  getSectionsVisibilitySummary,
  getVisibleMetricCards,
  isCategoryFieldVisible,
  isCategoryFieldVisibleForContext,
  isSectionVisible,
  mapFunctionToReportCategory,
  resolveReportConfigForUser,
  resolveReportUserProfile,
  validateReportAgainstConfig,
};

/**
 * Types de champs pris en charge par le schéma JSON centralisé des formulaires de rapport.
 */
export type ReportFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'currency'
  | 'date'
  | 'select'
  | 'multiselect'
  | 'checkbox';

export type ReportFieldTone = 'neutral' | 'emerald' | 'blue' | 'amber' | 'rose' | 'indigo' | 'cyan';

export type ReportVisibilityOperator =
  | 'equals'
  | 'not_equals'
  | 'includes'
  | 'gt'
  | 'non_empty'
  | 'in';

export type ReportJsonPrimitive = string | number | boolean;
export type ReportFieldValue = ReportJsonPrimitive | string[] | null | undefined;

export interface ReportFieldOption {
  value: string;
  label: string;
  description?: string;
}

export interface ReportFieldValidation {
  required?: boolean;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  step?: number;
  integer?: boolean;
  pattern?: string;
  message?: string;
}

/**
 * Condition atomique sérialisable en JSON évaluée sur les données métier du formulaire.
 */
export interface ReportFieldAtomicCondition {
  field: keyof AgentCategorySpecificData;
  operator: ReportVisibilityOperator;
  value?: ReportJsonPrimitive | string[];
  modes?: ReportFormMode[];
}

/**
 * Condition simple ou composite (ET / OU) 100 % sérialisable en JSON.
 */
export type ReportFieldVisibilityCondition =
  | ReportFieldAtomicCondition
  | { all: ReportFieldVisibilityCondition[]; modes?: ReportFormMode[] }
  | { any: ReportFieldVisibilityCondition[]; modes?: ReportFormMode[] };

/**
 * Définition complète et sérialisable d'un champ métier.
 */
export interface ReportFieldConfig {
  key: keyof AgentCategorySpecificData;
  label: string;
  type: ReportFieldType;
  placeholder?: string;
  helperText?: string;
  defaultValue?: ReportJsonPrimitive | string[];
  currency?: 'USD' | 'CDF';
  unit?: string;
  colSpan?: 1 | 2 | 3 | 4;
  group?: string;
  tone?: ReportFieldTone;
  options?: ReportFieldOption[];
  allowOther?: boolean;
  validation?: ReportFieldValidation;
  visibleWhen?: ReportFieldVisibilityCondition;
  requiredWhen?: ReportFieldVisibilityCondition;
  readOnlyWhen?: ReportFieldVisibilityCondition;
}

export interface ReportCategorySectionSchema {
  key: ReportFormSectionKey;
  visible: boolean;
  required: boolean;
  title?: string;
  description?: string;
}

/**
 * Schéma JSON complet d'une catégorie métier d'agent.
 */
export interface ReportCategoryFormSchema {
  category: AgentReportCategory;
  profile: ReportUserProfile;
  title: string;
  shortLabel: string;
  description: string;
  ruleNotice?: string;
  defaultReportType: ReportType;
  defaultPriority: ReportPriority;
  allowedReportTypes: Array<{ value: ReportType; label: string }>;
  billetageRequired: boolean;
  certificationStatement: string;
  defaultTemplates: ActivityTemplate[];
  defaultIndicators: QuantitativeIndicatorTemplate[];
  sections: ReportCategorySectionSchema[];
  fields: ReportFieldConfig[];
  /**
   * Pour le profil polyvalent : liste ordonnée des sous-catégories combinables dynamiquement.
   */
  composableCategories?: AgentReportCategory[];
  /**
   * Catégorie d'origine lorsque le champ est résolu dynamiquement pour un agent polyvalent.
   */
  sourceCategory?: AgentReportCategory;
}

export interface ResolvedReportFieldConfig extends ReportFieldConfig {
  sourceCategory: AgentReportCategory;
  visible: boolean;
  required: boolean;
  readOnly: boolean;
}

export interface ReportFormSchemaRegistry {
  version: string;
  updatedAt: string;
  currencies: Array<'USD' | 'CDF'>;
  categories: Record<AgentReportCategory, ReportCategoryFormSchema>;
}

export interface ReportFieldValidationResult {
  valid: boolean;
  error?: string;
}

export interface ReportCategoryValidationResult {
  valid: boolean;
  errors: Record<string, string>;
  firstError?: string;
}

export interface FullReportSubmissionInput {
  category: AgentReportCategory;
  data: AgentCategorySpecificData;
  formMode?: ReportFormMode;
  config?: ReportFormConfiguration;
  title: string;
  executiveSummary: string;
  activitiesCount: number;
  linkedBilletageId?: string | null;
  certifiedAccepted: boolean;
}

export interface FullReportSubmissionResult {
  valid: boolean;
  error?: string;
  fieldErrors: Record<string, string>;
}

const SECTION_ORDER: ReportFormSectionKey[] = [
  'general',
  'summary',
  'metrics',
  'category',
  'activities',
  'results',
  'difficulties',
  'recom',
  'billetage',
  'certification',
];

const POLYVALENT_SUBCATEGORY_OPTIONS: ReportFieldOption[] = [
  { value: 'guichetier', label: 'Guichetier' },
  { value: 'caisse', label: 'Caissier' },
  { value: 'comptable', label: 'Agent Comptable' },
  { value: 'agent_change', label: 'Agent de Change' },
  { value: 'agent_virtuel', label: 'Agent Virtuel' },
  { value: 'agent_terrain', label: 'Agent de Terrain' },
  { value: 'autre', label: 'Autre activité' },
];

const CURRENCY_OPTIONS: ReportFieldOption[] = [
  { value: 'USD', label: 'USD (Dollar américain)' },
  { value: 'CDF', label: 'CDF (Franc congolais)' },
];

const CATEGORY_FIELDS: Record<AgentReportCategory, ReportFieldConfig[]> = {
  guichetier: [
    {
      key: 'tellerOperationsCount',
      label: 'Opérations traitées',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'neutral',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'clientsServedCount',
      label: 'Clients servis',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'emerald',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'pendingTransactionsCount',
      label: 'Opérations en attente',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'amber',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'cancelledOrRejectedCount',
      label: 'Annulées / Rejetées',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'rose',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'tellerAnomaliesNotes',
      label: 'Anomalies de guichet constatées',
      type: 'text',
      placeholder: 'Ex: Refus pour signature non conforme, pièce expirée...',
      defaultValue: '',
      colSpan: 2,
      group: 'observations',
      tone: 'neutral',
      validation: { maxLength: 600 },
    },
    {
      key: 'technicalDifficultiesNotes',
      label: 'Difficultés techniques & observations guichet',
      type: 'text',
      placeholder: 'Ex: Ralentissement liaison, imprimante thermique...',
      defaultValue: '',
      colSpan: 2,
      group: 'observations',
      tone: 'neutral',
      validation: { maxLength: 600 },
    },
  ],

  caisse: [
    {
      key: 'cashRegisterIdentifier',
      label: 'Caisse concernée / N° Guichet',
      type: 'text',
      placeholder: 'Ex: Caisse Principale 1',
      defaultValue: '',
      colSpan: 2,
      group: 'identification',
      tone: 'neutral',
      validation: { maxLength: 120 },
    },
    {
      key: 'cashOperationsCount',
      label: 'Opérations de caisse traitées',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'identification',
      tone: 'neutral',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'cashDiscrepancyReason',
      label: 'Écarts constatés & justification',
      type: 'text',
      placeholder: 'Ex: Caisse équilibrée ou écart justifié par billet usé...',
      defaultValue: '',
      colSpan: 1,
      group: 'identification',
      tone: 'amber',
      validation: { maxLength: 500 },
    },
    {
      key: 'authorizedReceiptsUSD',
      label: 'Recettes USD',
      type: 'currency',
      currency: 'USD',
      unit: 'USD',
      defaultValue: 0,
      colSpan: 1,
      group: 'flux_usd',
      tone: 'emerald',
      validation: { min: 0, step: 0.01 },
    },
    {
      key: 'authorizedDisbursementsUSD',
      label: 'Décaissements USD',
      type: 'currency',
      currency: 'USD',
      unit: 'USD',
      defaultValue: 0,
      colSpan: 1,
      group: 'flux_usd',
      tone: 'rose',
      validation: { min: 0, step: 0.01 },
    },
    {
      key: 'authorizedReceiptsCDF',
      label: 'Recettes CDF',
      type: 'currency',
      currency: 'CDF',
      unit: 'CDF',
      defaultValue: 0,
      colSpan: 1,
      group: 'flux_cdf',
      tone: 'blue',
      validation: { min: 0, step: 100 },
    },
    {
      key: 'authorizedDisbursementsCDF',
      label: 'Décaissements CDF',
      type: 'currency',
      currency: 'CDF',
      unit: 'CDF',
      defaultValue: 0,
      colSpan: 1,
      group: 'flux_cdf',
      tone: 'rose',
      validation: { min: 0, step: 100 },
    },
    {
      key: 'cashIncidentsNotes',
      label: 'Incidents ou remarques de caisse',
      type: 'textarea',
      placeholder: 'Ex: Faux billet intercepté, besoin en petites coupures...',
      defaultValue: '',
      colSpan: 4,
      group: 'observations',
      tone: 'neutral',
      validation: { maxLength: 800 },
    },
  ],

  comptable: [
    {
      key: 'accountingPeriodName',
      label: 'Période comptable',
      type: 'text',
      placeholder: 'Ex: Clôture Mars 2026',
      defaultValue: '',
      colSpan: 2,
      group: 'controle',
      tone: 'indigo',
      validation: { maxLength: 120 },
    },
    {
      key: 'filesProcessedCount',
      label: 'Dossiers comptables traités',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'controle',
      tone: 'neutral',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'operationsBookedCount',
      label: 'Opérations comptabilisées',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'controle',
      tone: 'indigo',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'reconciliationsDoneCount',
      label: 'Rapprochements effectués',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'controle',
      tone: 'emerald',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'discrepanciesCount',
      label: 'Écarts constatés',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'anomalies',
      tone: 'amber',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'missingReceiptsCount',
      label: 'Pièces justificatives manquantes',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'anomalies',
      tone: 'rose',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'accountingCorrectiveActions',
      label: 'Actions correctives entreprises',
      type: 'textarea',
      placeholder: "Ex: Régularisation d'écriture, relance caissier...",
      helperText: 'Obligatoire dès qu’au moins un écart comptable est constaté.',
      defaultValue: '',
      colSpan: 2,
      group: 'suivi',
      tone: 'amber',
      validation: { maxLength: 800 },
      visibleWhen: {
        field: 'discrepanciesCount',
        operator: 'gt',
        value: 0,
        modes: ['guide'],
      },
      requiredWhen: {
        field: 'discrepanciesCount',
        operator: 'gt',
        value: 0,
      },
    },
    {
      key: 'accountingObservations',
      label: 'Observations & Recommandations comptables',
      type: 'textarea',
      placeholder: "Ex: Recommandation d'archivage physique des bordereaux...",
      defaultValue: '',
      colSpan: 2,
      group: 'suivi',
      tone: 'neutral',
      validation: { maxLength: 800 },
    },
  ],

  agent_change: [
    {
      key: 'exchangeCurrencies',
      label: 'Devises traitées sur la période',
      type: 'multiselect',
      defaultValue: ['USD', 'CDF'],
      colSpan: 4,
      group: 'parametres',
      tone: 'emerald',
      options: CURRENCY_OPTIONS,
      allowOther: true,
      helperText: 'Sélectionnez les devises traitées ou ajoutez une autre devise si nécessaire.',
    },
    {
      key: 'exchangeOperationsCount',
      label: 'Nombre de changes traités',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'neutral',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'exchangeVolumeUSD',
      label: 'Volume Total USD Traité',
      type: 'currency',
      currency: 'USD',
      unit: 'USD',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'emerald',
      validation: { min: 0, step: 0.01 },
    },
    {
      key: 'exchangeVolumeCDF',
      label: 'Volume Total CDF Traité',
      type: 'currency',
      currency: 'CDF',
      unit: 'CDF',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'blue',
      validation: { min: 0, step: 1000 },
    },
    {
      key: 'pendingExchangeOpsCount',
      label: 'Opérations en attente',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'amber',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'exchangeAnomaliesNotes',
      label: 'Écarts de taux, anomalies ou observations change',
      type: 'textarea',
      placeholder: 'Ex: Variation de taux de clôture, liquidités suffisantes...',
      defaultValue: '',
      colSpan: 4,
      group: 'observations',
      tone: 'neutral',
      validation: { maxLength: 800 },
    },
  ],

  agent_virtuel: [
    {
      key: 'virtualOperationsCount',
      label: 'Opérations virtuelles',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'cyan',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'requestsReceivedCount',
      label: 'Demandes reçues',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'neutral',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'requestsResolvedCount',
      label: 'Demandes résolues',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'emerald',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'pendingVirtualFilesCount',
      label: 'Dossiers en attente',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'volumes',
      tone: 'amber',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'technicalIncidentsCount',
      label: 'Incidents techniques',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'incidents',
      tone: 'amber',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'connectionIssuesCount',
      label: 'Coupures de connexion',
      type: 'number',
      defaultValue: 0,
      colSpan: 1,
      group: 'incidents',
      tone: 'rose',
      validation: { min: 0, step: 1, integer: true },
    },
    {
      key: 'virtualActionsTaken',
      label: 'Incidents techniques & Actions entreprises',
      type: 'textarea',
      placeholder: 'Ex: Basculement vers modem secondaire, validation manuelle effectuée...',
      helperText:
        'Requis en cas d’incident technique ou de coupure de connexion signalés sur la période.',
      defaultValue: '',
      colSpan: 4,
      group: 'incidents',
      tone: 'cyan',
      validation: { maxLength: 800 },
      visibleWhen: {
        modes: ['guide'],
        any: [
          { field: 'technicalIncidentsCount', operator: 'gt', value: 0 },
          { field: 'connectionIssuesCount', operator: 'gt', value: 0 },
        ],
      },
      requiredWhen: {
        any: [
          { field: 'technicalIncidentsCount', operator: 'gt', value: 0 },
          { field: 'connectionIssuesCount', operator: 'gt', value: 0 },
        ],
      },
    },
  ],

  agent_terrain: [
    {
      key: 'assignedMissionTitle',
      label: 'Mission attribuée',
      type: 'text',
      placeholder: 'Ex: Approvisionnement point de vente...',
      defaultValue: '',
      colSpan: 2,
      group: 'mission',
      tone: 'rose',
      validation: { maxLength: 180 },
    },
    {
      key: 'missionObjective',
      label: 'Objectif de mission',
      type: 'text',
      placeholder: 'Ex: Livraison sécurisée des fonds',
      defaultValue: '',
      colSpan: 1,
      group: 'mission',
      tone: 'neutral',
      validation: { maxLength: 240 },
    },
    {
      key: 'interventionLocation',
      label: "Lieu d'intervention",
      type: 'text',
      placeholder: 'Ex: Succursale Sud, Ville...',
      defaultValue: '',
      colSpan: 1,
      group: 'mission',
      tone: 'neutral',
      validation: { maxLength: 180 },
    },
    {
      key: 'fieldActivitiesCompleted',
      label: 'Activités réalisées sur le terrain',
      type: 'textarea',
      placeholder: 'Ex: Remise contradictoire avec signature du bordereau...',
      defaultValue: '',
      colSpan: 2,
      group: 'execution',
      tone: 'neutral',
      validation: { maxLength: 800 },
    },
    {
      key: 'fieldResultsObtained',
      label: 'Résultats obtenus',
      type: 'textarea',
      placeholder: 'Ex: Fonds livrés intégralement et accusé signé...',
      defaultValue: '',
      colSpan: 2,
      group: 'execution',
      tone: 'emerald',
      validation: { maxLength: 800 },
    },
    {
      key: 'fieldRecommendations',
      label: 'Recommandations de sécurité / logistique',
      type: 'textarea',
      placeholder: "Ex: Prévoir renfort d'escorte ou maintenance véhicule...",
      defaultValue: '',
      colSpan: 2,
      group: 'suivi',
      tone: 'amber',
      validation: { maxLength: 600 },
    },
    {
      key: 'fieldProofDocumentName',
      label: 'Référence justificatif / bordereau',
      type: 'text',
      placeholder: 'Ex: Bordereau #BR-2026-041 déposé au coffre',
      defaultValue: '',
      colSpan: 2,
      group: 'suivi',
      tone: 'neutral',
      validation: { maxLength: 200 },
    },
  ],

  polyvalent: [
    {
      key: 'activeSelectedCategories',
      label: 'Activités réellement exercées sur la période',
      type: 'multiselect',
      defaultValue: [],
      colSpan: 4,
      group: 'selection',
      tone: 'blue',
      options: POLYVALENT_SUBCATEGORY_OPTIONS,
      allowOther: true,
      helperText:
        'Chaque activité sélectionnée ajoute dynamiquement ses propres champs sans mélanger les totaux.',
      validation: {
        required: true,
        message: 'Sélectionnez au moins une activité exercée sur la période.',
      },
    },
    {
      key: 'otherPolyvalentActivity',
      label: 'Autre (+) activité exercée',
      type: 'text',
      placeholder: 'Ex: Logistique / Convoyage fonds / Accueil VIP...',
      defaultValue: '',
      colSpan: 4,
      group: 'selection',
      tone: 'blue',
      validation: { maxLength: 240 },
      visibleWhen: {
        any: [
          { field: 'activeSelectedCategories', operator: 'includes', value: 'autre' },
          { field: 'otherPolyvalentActivity', operator: 'non_empty' },
        ],
      },
    },
  ],

  autre: [
    {
      key: 'customCategoryLabel',
      label: 'Intitulé du rôle / poste exercé',
      type: 'text',
      placeholder: "Ex: Chauffeur convoyeur, Chargé conformité, Agent d'accueil...",
      defaultValue: '',
      colSpan: 2,
      group: 'personnalise',
      tone: 'amber',
      validation: {
        required: true,
        minLength: 2,
        maxLength: 140,
        message: "Veuillez préciser l'intitulé du rôle ou de l'activité exercée.",
      },
    },
    {
      key: 'customCategoryNotes',
      label: 'Détails et constats du volet personnalisé',
      type: 'textarea',
      placeholder: 'Ex: Missions spécifiques accomplies, kilomètres parcourus, observations...',
      defaultValue: '',
      colSpan: 2,
      group: 'personnalise',
      tone: 'neutral',
      validation: { maxLength: 1000 },
    },
  ],
};

const CATEGORY_METADATA: Record<
  AgentReportCategory,
  { title: string; shortLabel: string; description: string; ruleNotice?: string }
> = {
  guichetier: {
    title: 'Volet Guichetier — Accueil & Opérations Clientèle',
    shortLabel: 'Guichetier',
    description:
      'Suivi des opérations de guichet, clients servis, dossiers en attente et anomalies constatées.',
  },
  caisse: {
    title: 'Volet Caissier — Caisse, Recettes & Décaissements Distincts USD / CDF',
    shortLabel: 'Caissier',
    description:
      'Déclaration de la caisse tenue, ventilation stricte entre recettes et décaissements USD et CDF.',
    ruleNotice:
      'Les montants USD et CDF doivent rester strictement séparés dans des champs distincts.',
  },
  comptable: {
    title: 'Volet Comptable — Écritures, Rapprochements & Justificatifs',
    shortLabel: 'Comptable',
    description:
      'Pointage des dossiers comptables, écritures passées, rapprochements, écarts et pièces manquantes.',
  },
  agent_change: {
    title: 'Volet Agent de Change — Devises & Volumes Négociés (Zéro Amalgame)',
    shortLabel: 'Agent de Change',
    description:
      'Suivi des devises négociées, volumes USD/CDF séparés, opérations en attente et écarts de taux.',
    ruleNotice:
      'Les volumes USD et CDF ne sont jamais additionnés dans un même total sans conversion officielle traçable.',
  },
  agent_virtuel: {
    title: 'Volet Agent Virtuel — SMS, Flotte & Opérations Distantes',
    shortLabel: 'Agent Virtuel',
    description:
      'Suivi des opérations virtuelles, demandes clients reçues/résolues, incidents techniques et coupures.',
  },
  agent_terrain: {
    title: 'Volet Agent de Terrain & Missions Extérieures',
    shortLabel: 'Agent de Terrain',
    description:
      'Suivi des missions attribuées, lieux d’intervention, résultats obtenus et justificatifs.',
  },
  polyvalent: {
    title: 'Volet Agent Polyvalent — Multi-Services Dynamique',
    shortLabel: 'Polyvalent',
    description:
      'Combine dynamiquement les formulaires des activités réellement exercées sans double comptage.',
  },
  autre: {
    title: 'Autre Profil / Activité Spécifique (Saisie libre)',
    shortLabel: 'Autre',
    description:
      'Permet de déclarer un rôle ou une activité spécifique hors catégories standards.',
  },
};

const ALL_CATEGORIES: AgentReportCategory[] = [
  'comptable',
  'guichetier',
  'caisse',
  'agent_change',
  'agent_virtuel',
  'agent_terrain',
  'polyvalent',
  'autre',
];

function buildSectionsFromConfig(config: ReportFormConfiguration): ReportCategorySectionSchema[] {
  return SECTION_ORDER.map((key) => {
    const section = config.sections[key];
    return {
      key,
      visible: section?.visible ?? true,
      required: section?.required ?? false,
      ...(section?.title ? { title: section.title } : {}),
      ...(section?.description ? { description: section.description } : {}),
    };
  });
}

function buildCategorySchema(category: AgentReportCategory): ReportCategoryFormSchema {
  const profile = CATEGORY_TO_PROFILE[category] || 'general';
  const baseConfig = REPORT_FORM_CONFIGURATIONS[profile] || REPORT_FORM_CONFIGURATIONS.general;
  const meta = CATEGORY_METADATA[category];

  return {
    category,
    profile,
    title: meta.title,
    shortLabel: meta.shortLabel,
    description: meta.description,
    ...(meta.ruleNotice ? { ruleNotice: meta.ruleNotice } : {}),
    defaultReportType: baseConfig.defaultReportType,
    defaultPriority: baseConfig.defaultPriority,
    allowedReportTypes: baseConfig.allowedReportTypes.map((item) => ({ ...item })),
    billetageRequired: Boolean(baseConfig.sections.billetage.required),
    certificationStatement: baseConfig.sections.certification.statement,
    defaultTemplates: baseConfig.sections.activities.defaultTemplates.map((tpl) => ({ ...tpl })),
    defaultIndicators: baseConfig.sections.results.defaultIndicators.map((ind) => ({ ...ind })),
    sections: buildSectionsFromConfig(baseConfig),
    fields: CATEGORY_FIELDS[category].map((field) => cloneFieldConfig(field)),
    ...(category === 'polyvalent'
      ? { composableCategories: ALL_CATEGORIES.filter((item) => item !== 'polyvalent') }
      : {}),
  };
}

function cloneFieldConfig(field: ReportFieldConfig): ReportFieldConfig {
  return {
    ...field,
    ...(Array.isArray(field.defaultValue) ? { defaultValue: [...field.defaultValue] } : {}),
    ...(field.options ? { options: field.options.map((opt) => ({ ...opt })) } : {}),
    ...(field.validation ? { validation: { ...field.validation } } : {}),
    ...(field.visibleWhen ? { visibleWhen: cloneCondition(field.visibleWhen) } : {}),
    ...(field.requiredWhen ? { requiredWhen: cloneCondition(field.requiredWhen) } : {}),
    ...(field.readOnlyWhen ? { readOnlyWhen: cloneCondition(field.readOnlyWhen) } : {}),
  };
}

function cloneCondition(condition: ReportFieldVisibilityCondition): ReportFieldVisibilityCondition {
  if ('all' in condition) {
    return {
      all: condition.all.map(cloneCondition),
      ...(condition.modes ? { modes: [...condition.modes] } : {}),
    };
  }
  if ('any' in condition) {
    return {
      any: condition.any.map(cloneCondition),
      ...(condition.modes ? { modes: [...condition.modes] } : {}),
    };
  }
  return {
    ...condition,
    ...(Array.isArray(condition.value) ? { value: [...condition.value] } : {}),
    ...(condition.modes ? { modes: [...condition.modes] } : {}),
  };
}

/**
 * Registre JSON centralisé des formulaires de rapport d'Ets AMANI.
 * 100 % sérialisable en JSON (aucune fonction, composant React ou icône).
 */
export const REPORT_FORM_SCHEMA_JSON: ReportFormSchemaRegistry = {
  version: '1.0.0',
  updatedAt: '2026-12-19',
  currencies: ['USD', 'CDF'],
  categories: {
    comptable: buildCategorySchema('comptable'),
    guichetier: buildCategorySchema('guichetier'),
    caisse: buildCategorySchema('caisse'),
    agent_change: buildCategorySchema('agent_change'),
    agent_virtuel: buildCategorySchema('agent_virtuel'),
    agent_terrain: buildCategorySchema('agent_terrain'),
    polyvalent: buildCategorySchema('polyvalent'),
    autre: buildCategorySchema('autre'),
  },
};

function isNonEmptyValue(value: ReportFieldValue): boolean {
  if (value === undefined || value === null) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'number') return Number.isFinite(value);
  return Boolean(value);
}

/**
 * Évalue une règle de visibilité, d'obligation ou de lecture seule sérialisable en JSON.
 */
export function evaluateVisibilityCondition(
  condition: ReportFieldVisibilityCondition | undefined,
  data: AgentCategorySpecificData,
  formMode: ReportFormMode = 'guide'
): boolean {
  if (!condition) return true;

  if (condition.modes && condition.modes.length > 0 && !condition.modes.includes(formMode)) {
    // Si la condition ne cible que certains modes (ex: ['guide']), elle n'est pas restrictive hors de ces modes.
    return true;
  }

  if ('all' in condition) {
    return condition.all.every((sub) => evaluateVisibilityCondition(sub, data, formMode));
  }
  if ('any' in condition) {
    return condition.any.some((sub) => evaluateVisibilityCondition(sub, data, formMode));
  }

  const rawValue = data[condition.field] as ReportFieldValue;

  switch (condition.operator) {
    case 'equals':
      return rawValue === condition.value;
    case 'not_equals':
      return rawValue !== condition.value;
    case 'includes':
      if (Array.isArray(rawValue)) {
        return rawValue.includes(String(condition.value ?? ''));
      }
      if (typeof rawValue === 'string') {
        return rawValue.includes(String(condition.value ?? ''));
      }
      return false;
    case 'gt':
      return typeof rawValue === 'number' && Number.isFinite(rawValue) && rawValue > Number(condition.value ?? 0);
    case 'non_empty':
      return isNonEmptyValue(rawValue);
    case 'in':
      if (!Array.isArray(condition.value)) return false;
      return condition.value.includes(String(rawValue ?? ''));
    default:
      return true;
  }
}

function evaluateRuleCondition(
  condition: ReportFieldVisibilityCondition | undefined,
  data: AgentCategorySpecificData,
  formMode: ReportFormMode = 'guide'
): boolean {
  if (!condition) return false;
  if (condition.modes && condition.modes.length > 0 && !condition.modes.includes(formMode)) {
    return false;
  }
  return evaluateVisibilityCondition(condition, data, formMode);
}

/**
 * Retourne la copie exploitable du registre JSON complet.
 */
export function getReportFormSchemaJson(): ReportFormSchemaRegistry {
  return REPORT_FORM_SCHEMA_JSON;
}

/**
 * Sérialise le registre complet en chaîne JSON formatée.
 */
export function serializeReportFormSchema(space: number = 2): string {
  return JSON.stringify(REPORT_FORM_SCHEMA_JSON, null, space);
}

/**
 * Retourne le schéma JSON correspondant à une catégorie métier d'agent.
 */
export function getCategoryFormSchema(category: AgentReportCategory): ReportCategoryFormSchema {
  return REPORT_FORM_SCHEMA_JSON.categories[category] ?? REPORT_FORM_SCHEMA_JSON.categories.autre;
}

/**
 * Retourne l'ensemble des schémas JSON par catégorie métier.
 */
export function getAllCategoryFormSchemas(): ReportCategoryFormSchema[] {
  return ALL_CATEGORIES.map((category) => REPORT_FORM_SCHEMA_JSON.categories[category]);
}

/**
 * Résout directement le schéma JSON adapté à un utilisateur connecté en réutilisant
 * `resolveReportConfigForUser` de `reportFormConfig.ts`.
 */
export function getSchemaForUser(user?: {
  function?: UserFunction | string | null;
  functions?: Array<UserFunction | string> | null;
  role?: UserRole | string | null;
  multiServiceEnabled?: boolean;
  serviceAssignments?: Array<{
    service: UserFunction;
    status: string;
    active: boolean;
    endAt?: number;
  }>;
} | null): ReportCategoryFormSchema {
  const config = resolveReportConfigForUser(user);
  return getCategoryFormSchema(config.defaultCategory);
}

function isFieldAllowedInBaseConfig(
  category: AgentReportCategory,
  fieldKey: keyof AgentCategorySpecificData,
  formMode: ReportFormMode
): boolean {
  if (formMode === 'personnalise') return true;
  // Les champs d'auto-description propres aux profils « polyvalent » et « autre » restent toujours accessibles.
  if (category === 'autre' && (fieldKey === 'customCategoryLabel' || fieldKey === 'customCategoryNotes')) {
    return true;
  }
  if (
    category === 'polyvalent' &&
    (fieldKey === 'activeSelectedCategories' || fieldKey === 'otherPolyvalentActivity')
  ) {
    return true;
  }
  const profile = CATEGORY_TO_PROFILE[category] || 'general';
  const baseConfig = REPORT_FORM_CONFIGURATIONS[profile] || REPORT_FORM_CONFIGURATIONS.general;
  return baseConfig.sections.category.allowedFields.includes(fieldKey);
}

/**
 * Indique si un champ est actuellement obligatoire selon sa configuration et les données saisies.
 */
export function isCategoryFieldRequired(
  field: ReportFieldConfig,
  data: AgentCategorySpecificData,
  formMode: ReportFormMode = 'guide'
): boolean {
  return Boolean(field.validation?.required) || evaluateRuleCondition(field.requiredWhen, data, formMode);
}

/**
 * Indique si un champ est actuellement en lecture seule selon sa configuration conditionnelle.
 */
export function isCategoryFieldReadOnly(
  field: ReportFieldConfig,
  data: AgentCategorySpecificData,
  formMode: ReportFormMode = 'guide'
): boolean {
  return evaluateRuleCondition(field.readOnlyWhen, data, formMode);
}

/**
 * Retourne les champs résolus pour une catégorie (avec composition dynamique sans doublon
 * pour le profil `polyvalent` et évaluation de la visibilité conditionnelle).
 */
export function getResolvedCategoryFields(
  category: AgentReportCategory,
  data: AgentCategorySpecificData = {},
  formMode: ReportFormMode = 'guide',
  includeAll: boolean = false
): ResolvedReportFieldConfig[] {
  const schema = getCategoryFormSchema(category);
  const candidateFields: Array<{ field: ReportFieldConfig; sourceCategory: AgentReportCategory }> = [];
  const seenKeys = new Set<keyof AgentCategorySpecificData>();

  const pushUnique = (field: ReportFieldConfig, sourceCategory: AgentReportCategory) => {
    if (seenKeys.has(field.key)) return;
    seenKeys.add(field.key);
    candidateFields.push({ field, sourceCategory });
  };

  for (const field of schema.fields) {
    pushUnique(field, category);
  }

  if (category === 'polyvalent') {
    const selected = Array.isArray(data.activeSelectedCategories)
      ? data.activeSelectedCategories
      : [];
    for (const rawSub of selected) {
      const subCategory = rawSub as AgentReportCategory;
      if (subCategory === 'polyvalent' || !(subCategory in REPORT_FORM_SCHEMA_JSON.categories)) {
        continue;
      }
      const subSchema = REPORT_FORM_SCHEMA_JSON.categories[subCategory];
      for (const field of subSchema.fields) {
        pushUnique(field, subCategory);
      }
    }
  }

  const resolved: ResolvedReportFieldConfig[] = candidateFields.map(({ field, sourceCategory }) => {
    const allowedByProfile = isFieldAllowedInBaseConfig(sourceCategory, field.key, formMode);
    const visibleByCondition =
      formMode === 'personnalise'
        ? true
        : evaluateVisibilityCondition(field.visibleWhen, data, formMode);
    const visible = allowedByProfile && visibleByCondition;
    return {
      ...field,
      sourceCategory,
      visible,
      required: visible && isCategoryFieldRequired(field, data, formMode),
      readOnly: isCategoryFieldReadOnly(field, data, formMode),
    };
  });

  return includeAll ? resolved : resolved.filter((field) => field.visible);
}

/**
 * Construit les valeurs initiales propres d'une catégorie à partir du schéma JSON.
 */
export function getDefaultCategoryData(category: AgentReportCategory): AgentCategorySpecificData {
  const schema = getCategoryFormSchema(category);
  const defaults: Partial<Record<keyof AgentCategorySpecificData, ReportJsonPrimitive | string[]>> = {};

  for (const field of schema.fields) {
    if (field.defaultValue !== undefined) {
      defaults[field.key] = Array.isArray(field.defaultValue)
        ? [...field.defaultValue]
        : field.defaultValue;
    }
  }

  return defaults as AgentCategorySpecificData;
}

/**
 * Valide la valeur d'un champ métier individuel par rapport à ses règles JSON.
 */
export function validateCategoryFieldValue(
  field: ReportFieldConfig,
  value: ReportFieldValue,
  data: AgentCategorySpecificData = {},
  formMode: ReportFormMode = 'guide'
): ReportFieldValidationResult {
  const rules = field.validation;
  const required = isCategoryFieldRequired(field, data, formMode);

  if (required && !isNonEmptyValue(value)) {
    return {
      valid: false,
      error: rules?.message || `Le champ « ${field.label} » est obligatoire.`,
    };
  }

  if (!isNonEmptyValue(value)) {
    return { valid: true };
  }

  if (field.type === 'number' || field.type === 'currency') {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) {
      return {
        valid: false,
        error: rules?.message || `Le champ « ${field.label} » doit être un nombre valide.`,
      };
    }
    if (rules?.integer && !Number.isInteger(num)) {
      return {
        valid: false,
        error: rules.message || `Le champ « ${field.label} » doit être un nombre entier.`,
      };
    }
    if (rules?.min !== undefined && num < rules.min) {
      return {
        valid: false,
        error:
          rules.message ||
          `Le champ « ${field.label} » doit être supérieur ou égal à ${rules.min}.`,
      };
    }
    if (rules?.max !== undefined && num > rules.max) {
      return {
        valid: false,
        error:
          rules.message ||
          `Le champ « ${field.label} » doit être inférieur ou égal à ${rules.max}.`,
      };
    }
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (rules?.minLength !== undefined && trimmed.length < rules.minLength) {
      return {
        valid: false,
        error:
          rules.message ||
          `Le champ « ${field.label} » doit contenir au moins ${rules.minLength} caractères.`,
      };
    }
    if (rules?.maxLength !== undefined && trimmed.length > rules.maxLength) {
      return {
        valid: false,
        error:
          rules.message ||
          `Le champ « ${field.label} » ne peut pas dépasser ${rules.maxLength} caractères.`,
      };
    }
    if (rules?.pattern) {
      const regex = new RegExp(rules.pattern);
      if (!regex.test(trimmed)) {
        return {
          valid: false,
          error: rules.message || `Le format du champ « ${field.label} » est invalide.`,
        };
      }
    }
  }

  if (field.type === 'select' && field.options && !field.allowOther && typeof value === 'string') {
    const allowedValues = field.options.map((opt) => opt.value);
    if (!allowedValues.includes(value)) {
      return {
        valid: false,
        error: rules?.message || `La valeur sélectionnée pour « ${field.label} » est invalide.`,
      };
    }
  }

  return { valid: true };
}

/**
 * Valide l'ensemble des champs visibles d'une catégorie métier à partir des règles JSON.
 */
export function validateCategoryFormData(
  category: AgentReportCategory,
  data: AgentCategorySpecificData = {},
  formMode: ReportFormMode = 'guide'
): ReportCategoryValidationResult {
  const fields = getResolvedCategoryFields(category, data, formMode, false);
  const errors: Record<string, string> = {};

  for (const field of fields) {
    const value = data[field.key] as ReportFieldValue;
    const result = validateCategoryFieldValue(field, value, data, formMode);
    if (!result.valid && result.error) {
      errors[field.key] = result.error;
    }
  }

  const firstError = Object.values(errors)[0];
  return {
    valid: Object.keys(errors).length === 0,
    errors,
    ...(firstError ? { firstError } : {}),
  };
}

/**
 * Validation complète d'une soumission de rapport : délègue les contrôles globaux
 * à `validateReportAgainstConfig` puis applique les validations JSON du volet métier.
 */
export function validateFullReportSubmission(
  params: FullReportSubmissionInput
): FullReportSubmissionResult {
  const formMode = params.formMode ?? 'guide';
  const profile = CATEGORY_TO_PROFILE[params.category] || 'general';
  const config =
    params.config ?? REPORT_FORM_CONFIGURATIONS[profile] ?? REPORT_FORM_CONFIGURATIONS.general;

  const baseCheck = validateReportAgainstConfig(config, formMode, {
    title: params.title,
    executiveSummary: params.executiveSummary,
    activitiesCount: params.activitiesCount,
    linkedBilletageId: params.linkedBilletageId,
    certifiedAccepted: params.certifiedAccepted,
  });

  if (!baseCheck.valid) {
    return {
      valid: false,
      error: baseCheck.error,
      fieldErrors: {},
    };
  }

  const categoryCheck = validateCategoryFormData(params.category, params.data, formMode);
  if (!categoryCheck.valid) {
    return {
      valid: false,
      error: categoryCheck.firstError,
      fieldErrors: categoryCheck.errors,
    };
  }

  return {
    valid: true,
    fieldErrors: {},
  };
}
