import type { UserFunction, UserRole } from './auth';

/**
 * Les 17 permissions opérationnelles granulaires du Module Opérations Ets AMANI.
 * Chaque action de terrain, caisse, bordereau, supervision et rapprochement est contrôlée.
 */
export type OperationPermissionKey =
  | 'op.receive_cash'
  | 'op.count_cash'
  | 'op.prepare_bordereau'
  | 'op.transmit_bordereau'
  | 'op.execute_deposit'
  | 'op.execute_withdrawal'
  | 'op.execute_virtual_exchange'
  | 'op.execute_cash_exchange'
  | 'op.serve_cash'
  | 'op.confirm_handover'
  | 'op.view_transactions'
  | 'op.view_stats'
  | 'op.print_bordereaux'
  | 'op.supervise_validate'
  | 'op.cancel_operation'
  | 'op.reconcile'
  | 'op.view_reports';

/**
 * Marqueur stocké dans `user.permissions` lorsqu'un supérieur hiérarchique
 * a explicitement personnalisé les droits opérationnels de l'utilisateur.
 * Lorsqu'il est présent, seuls les droits `op.*` explicites s'appliquent.
 */
export const CUSTOM_OP_PERMISSIONS_MARKER = 'op.custom_configured';

export interface OperationPermissionDefinition {
  key: OperationPermissionKey;
  label: string;
  description: string;
  group: 'caisse' | 'execution' | 'bordereau' | 'controle';
  groupLabel: string;
}

export const OPERATION_PERMISSION_DEFINITIONS: OperationPermissionDefinition[] = [
  {
    key: 'op.receive_cash',
    label: "Recevoir de l'argent physique",
    description: 'Enregistrer la réception matérielle de billets auprès d’un client ou agent.',
    group: 'caisse',
    groupLabel: 'Caisse & Remise de fonds',
  },
  {
    key: 'op.count_cash',
    label: "Compter l'argent",
    description: 'Vérifier et certifier le comptage physique des coupures reçues ou à remettre.',
    group: 'caisse',
    groupLabel: 'Caisse & Remise de fonds',
  },
  {
    key: 'op.serve_cash',
    label: "Servir de l'argent physique",
    description: 'Décaisser du numéraire au guichet lors d’un retrait ou d’un change Cash.',
    group: 'caisse',
    groupLabel: 'Caisse & Remise de fonds',
  },
  {
    key: 'op.confirm_handover',
    label: 'Confirmer la remise des fonds',
    description: 'Attester la remise effective des fonds physiques ou électroniques au bénéficiaire.',
    group: 'caisse',
    groupLabel: 'Caisse & Remise de fonds',
  },
  {
    key: 'op.execute_deposit',
    label: 'Exécuter un dépôt',
    description: 'Exécuter un dépôt physique vers Mobile Money ou compte client/abonné.',
    group: 'execution',
    groupLabel: 'Exécution des opérations',
  },
  {
    key: 'op.execute_withdrawal',
    label: 'Exécuter un retrait',
    description: 'Traiter un retrait physique suite à réception de fonds virtuels.',
    group: 'execution',
    groupLabel: 'Exécution des opérations',
  },
  {
    key: 'op.execute_virtual_exchange',
    label: 'Exécuter un change virtuel',
    description: 'Convertir ou échanger des soldes entre comptes/opérateurs virtuels et devises.',
    group: 'execution',
    groupLabel: 'Exécution des opérations',
  },
  {
    key: 'op.execute_cash_exchange',
    label: 'Exécuter un change Cash',
    description: 'Effectuer un change physique USD ↔ CDF au guichet.',
    group: 'execution',
    groupLabel: 'Exécution des opérations',
  },
  {
    key: 'op.prepare_bordereau',
    label: 'Préparer un bordereau',
    description: 'Regrouper des opérations ou remises dans un bordereau numéroté.',
    group: 'bordereau',
    groupLabel: 'Bordereaux & Impressions',
  },
  {
    key: 'op.transmit_bordereau',
    label: 'Transmettre un bordereau',
    description: 'Envoyer officiellement un bordereau au destinataire ou à la supervision.',
    group: 'bordereau',
    groupLabel: 'Bordereaux & Impressions',
  },
  {
    key: 'op.print_bordereaux',
    label: 'Imprimer les bordereaux',
    description: 'Accéder à la version imprimable et aux justificatifs de bordereaux.',
    group: 'bordereau',
    groupLabel: 'Bordereaux & Impressions',
  },
  {
    key: 'op.view_transactions',
    label: 'Consulter les transactions',
    description: 'Consulter la liste unifiée des transactions issues du Module Opérations.',
    group: 'controle',
    groupLabel: 'Suivi, Contrôle & Rapprochement',
  },
  {
    key: 'op.view_stats',
    label: 'Consulter les statistiques',
    description: 'Visualiser les volumes, commissions et taux de réussite opérationnels.',
    group: 'controle',
    groupLabel: 'Suivi, Contrôle & Rapprochement',
  },
  {
    key: 'op.supervise_validate',
    label: 'Valider ou superviser certaines opérations',
    description: 'Clôturer, valider la conformité ou arbitrer les litiges opérationnels.',
    group: 'controle',
    groupLabel: 'Suivi, Contrôle & Rapprochement',
  },
  {
    key: 'op.cancel_operation',
    label: 'Annuler une opération selon les règles autorisées',
    description: 'Annuler une opération non clôturée avec motif traçable.',
    group: 'controle',
    groupLabel: 'Suivi, Contrôle & Rapprochement',
  },
  {
    key: 'op.reconcile',
    label: 'Effectuer un rapprochement',
    description: 'Rapprocher les opérations avec les SMS opérateurs, le grand livre et les bordereaux.',
    group: 'controle',
    groupLabel: 'Suivi, Contrôle & Rapprochement',
  },
  {
    key: 'op.view_reports',
    label: 'Accéder aux rapports opérationnels',
    description: 'Consulter et exporter les rapports de contrôle et synthèses opérationnelles.',
    group: 'controle',
    groupLabel: 'Suivi, Contrôle & Rapprochement',
  },
];

export const ALL_OPERATION_PERMISSION_KEYS: OperationPermissionKey[] =
  OPERATION_PERMISSION_DEFINITIONS.map((d) => d.key);

/**
 * Préréglages stricts par fonction d'agent (principe du moindre privilège).
 * Aucun droit superflu n'est attribué automatiquement, même en cas de polyvalence.
 */
export const DEFAULT_AGENT_FUNCTION_OPERATION_PERMISSIONS: Record<
  UserFunction,
  OperationPermissionKey[]
> = {
  guichetier: [
    'op.receive_cash',
    'op.count_cash',
    'op.execute_deposit',
    'op.execute_withdrawal',
    'op.serve_cash',
    'op.confirm_handover',
    'op.prepare_bordereau',
    'op.print_bordereaux',
    'op.view_transactions',
  ],
  caisse: [
    'op.receive_cash',
    'op.count_cash',
    'op.serve_cash',
    'op.confirm_handover',
    'op.prepare_bordereau',
    'op.transmit_bordereau',
    'op.print_bordereaux',
    'op.view_transactions',
    'op.view_stats',
  ],
  comptabilite: [
    'op.count_cash',
    'op.prepare_bordereau',
    'op.transmit_bordereau',
    'op.print_bordereaux',
    'op.view_transactions',
    'op.view_stats',
    'op.reconcile',
    'op.view_reports',
  ],
  comptable: [
    'op.count_cash',
    'op.prepare_bordereau',
    'op.transmit_bordereau',
    'op.print_bordereaux',
    'op.view_transactions',
    'op.view_stats',
    'op.reconcile',
    'op.view_reports',
  ],
  agent_virtuel: [
    'op.execute_virtual_exchange',
    'op.execute_deposit',
    'op.confirm_handover',
    'op.view_transactions',
    'op.view_stats',
  ],
  agent_vodae: [
    'op.execute_deposit',
    'op.execute_withdrawal',
    'op.execute_virtual_exchange',
    'op.confirm_handover',
    'op.view_transactions',
  ],
  agent_operateur_mobile: [
    'op.execute_deposit',
    'op.execute_withdrawal',
    'op.execute_virtual_exchange',
    'op.confirm_handover',
    'op.view_transactions',
  ],
  agent_change: [
    'op.receive_cash',
    'op.count_cash',
    'op.execute_cash_exchange',
    'op.execute_virtual_exchange',
    'op.serve_cash',
    'op.confirm_handover',
    'op.view_transactions',
  ],
  agent_terrain: [
    'op.receive_cash',
    'op.prepare_bordereau',
    'op.transmit_bordereau',
    'op.confirm_handover',
    'op.view_transactions',
  ],
  chauffeur: [],
  cleaner: [],
};

export const DEFAULT_ROLE_OPERATION_PERMISSIONS: Record<
  UserRole,
  OperationPermissionKey[]
> = {
  administrateur_systeme: [...ALL_OPERATION_PERMISSION_KEYS],
  directeur_general: [...ALL_OPERATION_PERMISSION_KEYS],
  administrateur_agence: [
    'op.count_cash',
    'op.prepare_bordereau',
    'op.transmit_bordereau',
    'op.confirm_handover',
    'op.view_transactions',
    'op.view_stats',
    'op.print_bordereaux',
    'op.supervise_validate',
    'op.cancel_operation',
    'op.reconcile',
    'op.view_reports',
  ],
  agent: [],
  abonne: [],
  client: [],
};
