import type { AppUser, UserFunction, UserRole } from '../types/auth';
import {
  ALL_OPERATION_PERMISSION_KEYS,
  CUSTOM_OP_PERMISSIONS_MARKER,
  DEFAULT_AGENT_FUNCTION_OPERATION_PERMISSIONS,
  DEFAULT_ROLE_OPERATION_PERMISSIONS,
  OPERATION_PERMISSION_DEFINITIONS,
  type OperationPermissionKey,
} from '../types/operationPermissions';
import { recordAuditLog } from './AuditService';
import { saveUserRecordChanges } from './UserDatabaseService';

const OP_KEY_SET = new Set<string>(ALL_OPERATION_PERMISSION_KEYS);

export function isOperationPermissionKey(value: string): value is OperationPermissionKey {
  return OP_KEY_SET.has(value);
}

/**
 * Calcule l'ensemble effectif des permissions opérationnelles pour un utilisateur.
 *
 * Règle métier critique :
 * - `directeur_general` et `administrateur_systeme` actifs/approuvés disposent de l'ensemble des 17 permissions.
 * - Un `Agent polyvalent` (`multiServiceEnabled === true`) NE reçoit JAMAIS automatiquement
 *   les permissions de tous les services ni toutes les permissions d'exécution.
 * - Si le marqueur `op.custom_configured` est présent dans `user.permissions`,
 *   seules les permissions `op.*` explicitement cochées par la hiérarchie s'appliquent.
 * - Sinon, pour un agent, seul le préréglage strict de sa fonction principale (`user.function`)
 *   + éventuels droits `op.*` explicitement ajoutés s'appliquent.
 */
export function resolveEffectiveOperationPermissions(
  user: Pick<
    AppUser,
    'uid' | 'role' | 'status' | 'isApproved' | 'function' | 'permissions' | 'multiServiceEnabled'
  > | null | undefined,
): Set<OperationPermissionKey> {
  const result = new Set<OperationPermissionKey>();
  if (!user) return result;

  const isSuspendedOrRejected =
    user.status === 'suspended' ||
    user.status === 'disabled' ||
    user.status === 'rejected';
  if (isSuspendedOrRejected || user.isApproved !== true) {
    return result;
  }

  const normalizedRole = (user.role || '').trim().toLowerCase() as UserRole;
  if (
    normalizedRole === 'administrateur_systeme' ||
    normalizedRole === 'directeur_general'
  ) {
    ALL_OPERATION_PERMISSION_KEYS.forEach((k) => result.add(k));
    return result;
  }

  if (normalizedRole === 'client' || normalizedRole === 'abonne') {
    return result;
  }

  const rawPerms = Array.isArray(user.permissions) ? user.permissions : [];
  const hasWildcard = rawPerms.includes('*') || rawPerms.includes('op.*');

  // Sécurité : un agent avec wildcard historique conserve uniquement les droits explicitement accordés
  // s'il est en mode personnalisé, ou s'il est admin d'agence.
  if (hasWildcard && normalizedRole === 'administrateur_agence') {
    ALL_OPERATION_PERMISSION_KEYS.forEach((k) => result.add(k));
    return result;
  }

  const hasCustomOverride = rawPerms.includes(CUSTOM_OP_PERMISSIONS_MARKER);

  if (hasCustomOverride) {
    rawPerms.forEach((perm) => {
      if (isOperationPermissionKey(perm)) {
        result.add(perm);
      }
    });
    return result;
  }

  if (normalizedRole === 'administrateur_agence') {
    DEFAULT_ROLE_OPERATION_PERMISSIONS.administrateur_agence.forEach((k) => result.add(k));
  } else if (normalizedRole === 'agent') {
    // Uniquement le profil de base de sa fonction principale (jamais d'élargissement auto pour multiServiceEnabled)
    const primaryFn = (user.function || 'guichetier') as UserFunction;
    const basePreset = DEFAULT_AGENT_FUNCTION_OPERATION_PERMISSIONS[primaryFn] || [];
    basePreset.forEach((k) => result.add(k));
  }

  // Ajouter les droits op.* explicitement attribués
  rawPerms.forEach((perm) => {
    if (isOperationPermissionKey(perm)) {
      result.add(perm);
    }
  });

  return result;
}

export function hasOperationPermission(
  user: Pick<
    AppUser,
    'uid' | 'role' | 'status' | 'isApproved' | 'function' | 'permissions' | 'multiServiceEnabled'
  > | null | undefined,
  permission: OperationPermissionKey,
): boolean {
  return resolveEffectiveOperationPermissions(user).has(permission);
}

export function hasAnyOperationPermission(
  user: Pick<
    AppUser,
    'uid' | 'role' | 'status' | 'isApproved' | 'function' | 'permissions' | 'multiServiceEnabled'
  > | null | undefined,
  permissions: OperationPermissionKey[],
): boolean {
  const effective = resolveEffectiveOperationPermissions(user);
  return permissions.some((p) => effective.has(p));
}

/**
 * Vérifie une permission granulaire dédiée au module Change / Taux DG / Paiements.
 * Séparée des 17 permissions opérationnelles historiques pour préserver la compatibilité.
 * Jamais attribuée automatiquement à un agent simple ou polyvalent.
 */
export function hasExchangePermission(
  user: Pick<
    AppUser,
    'uid' | 'role' | 'status' | 'isApproved' | 'function' | 'permissions' | 'multiServiceEnabled'
  > | null | undefined,
  permission: import('../types/exchange').ExchangePermissionKey,
): boolean {
  if (!user) return false;
  const isSuspendedOrRejected =
    user.status === 'suspended' ||
    user.status === 'disabled' ||
    user.status === 'rejected';
  if (isSuspendedOrRejected || user.isApproved !== true) return false;

  const normalizedRole = (user.role || '').trim().toLowerCase() as UserRole;
  if (
    normalizedRole === 'directeur_general' ||
    normalizedRole === 'administrateur_systeme'
  ) {
    return true;
  }

  if (normalizedRole === 'client' || normalizedRole === 'abonne') {
    return false;
  }

  const rawPerms = Array.isArray(user.permissions) ? user.permissions : [];
  if (permission === 'op.manage_exchange_rates') {
    // Seuls DG / Admin Système (ou permission explicite accordée par DG) gèrent les taux globaux.
    return rawPerms.includes('op.manage_exchange_rates');
  }
  if (normalizedRole === 'administrateur_agence' && rawPerms.includes('*')) {
    return true;
  }
  return rawPerms.includes(permission);
}

export function assertExchangePermission(
  user: Pick<
    AppUser,
    'uid' | 'role' | 'status' | 'isApproved' | 'function' | 'permissions' | 'multiServiceEnabled'
  > | null | undefined,
  permission: import('../types/exchange').ExchangePermissionKey,
  customMessage?: string,
): void {
  if (!hasExchangePermission(user, permission)) {
    throw new Error(
      customMessage ||
        `Permission refusée : l'autorisation "${permission}" est requise pour cette action.`,
    );
  }
}

export function getOperationPermissionLabel(permission: OperationPermissionKey): string {
  return (
    OPERATION_PERMISSION_DEFINITIONS.find((d) => d.key === permission)?.label || permission
  );
}

export function assertOperationPermission(
  user: Pick<
    AppUser,
    'uid' | 'role' | 'status' | 'isApproved' | 'function' | 'permissions' | 'multiServiceEnabled'
  > | null | undefined,
  permission: OperationPermissionKey,
  customMessage?: string,
): void {
  if (!user) {
    throw new Error('Authentification requise pour effectuer cette opération.');
  }
  if (!hasOperationPermission(user, permission)) {
    const label = getOperationPermissionLabel(permission);
    throw new Error(
      customMessage ||
        `Permission refusée : l'action « ${label} » (${permission}) n'est pas autorisée pour votre profil.`,
    );
  }
}

export function canConfigureOperationPermissions(actor: AppUser | null | undefined): boolean {
  if (!actor || !actor.isApproved || actor.status !== 'active') return false;
  if (
    actor.role === 'directeur_general' ||
    actor.role === 'administrateur_systeme'
  ) {
    return true;
  }
  if (actor.role === 'administrateur_agence') {
    return (
      actor.permissions?.includes('users.manage') ||
      actor.permissions?.includes('*') ||
      hasOperationPermission(actor, 'op.supervise_validate')
    );
  }
  return false;
}

/**
 * Construit le tableau complet des permissions d'un utilisateur en remplaçant les clés `op.*`
 * tout en préservant les autres permissions applicatives (ex: `billetage.access`, `reports.submit`).
 */
export function buildUpdatedPermissionsArray(
  existingPermissions: string[] | undefined,
  selectedOperationPermissions: OperationPermissionKey[],
  markAsCustomConfigured = true,
): string[] {
  const preserved = (existingPermissions || []).filter(
    (p) => !p.startsWith('op.') && p !== CUSTOM_OP_PERMISSIONS_MARKER,
  );
  const uniqueOpKeys = Array.from(
    new Set(selectedOperationPermissions.filter((p) => isOperationPermissionKey(p))),
  );
  const result = [...preserved, ...uniqueOpKeys];
  if (markAsCustomConfigured) {
    result.push(CUSTOM_OP_PERMISSIONS_MARKER);
  }
  return Array.from(new Set(result));
}

/**
 * Sauvegarde les permissions opérationnelles configurées par la hiérarchie (Offline-First + Firestore + Audit).
 */
export async function saveUserOperationPermissions(params: {
  targetUid: string;
  existingPermissions: string[] | undefined;
  selectedOperationPermissions: OperationPermissionKey[];
  targetRole: UserRole;
  targetAgencyId?: string | null;
  actor: AppUser;
}): Promise<string[]> {
  const {
    targetUid,
    existingPermissions,
    selectedOperationPermissions,
    targetRole,
    targetAgencyId,
    actor,
  } = params;

  if (!canConfigureOperationPermissions(actor)) {
    throw new Error(
      'Accès refusé : seule la hiérarchie habilitée peut configurer les permissions opérationnelles.',
    );
  }

  if (targetRole === 'directeur_general' || targetRole === 'administrateur_systeme') {
    throw new Error(
      'Les comptes Direction Générale et Administrateur Système conservent leurs privilèges natifs.',
    );
  }

  if (
    actor.role === 'administrateur_agence' &&
    actor.agencyId &&
    targetAgencyId &&
    actor.agencyId !== targetAgencyId
  ) {
    throw new Error(
      "Sécurité d'agence : vous ne pouvez configurer les permissions que pour le personnel de votre agence.",
    );
  }

  const nextPermissions = buildUpdatedPermissionsArray(
    existingPermissions,
    selectedOperationPermissions,
    true,
  );

  await saveUserRecordChanges(
    targetUid,
    { permissions: nextPermissions },
    { uid: actor.uid, name: actor.displayName, role: actor.role },
    { skipAudit: true },
  );

  await recordAuditLog({
    action: 'Configuration des permissions opérationnelles',
    category: 'rbac',
    severity: 'security',
    details: `${actor.displayName} a configuré ${selectedOperationPermissions.length} permission(s) opérationnelle(s) pour ${targetUid}.`,
    actorName: actor.displayName,
    actorRole: actor.role,
    actorUid: actor.uid,
    agencyId: targetAgencyId ?? actor.agencyId ?? undefined,
  });

  return nextPermissions;
}

export interface SeparationOfDutiesAlert {
  code: string;
  label: string;
  description: string;
}

/**
 * Analyse la matrice des permissions opérationnelles pour signaler tout cumul sensible
 * contraire au principe bancaire de séparation des responsabilités (four-eyes).
 */
export function detectSeparationOfDutiesConflicts(
  effectivePermissions: Iterable<OperationPermissionKey>,
): SeparationOfDutiesAlert[] {
  const perms = new Set(effectivePermissions);
  const alerts: SeparationOfDutiesAlert[] = [];

  if (perms.has('op.receive_cash') && perms.has('op.supervise_validate')) {
    alerts.push({
      code: 'CASH_AND_SUPERVISE',
      label: 'Cumul Caisse + Validation',
      description: "L'agent peut recevoir du cash et valider/superviser des opérations.",
    });
  }
  if (
    (perms.has('op.execute_deposit') ||
      perms.has('op.execute_withdrawal') ||
      perms.has('op.execute_virtual_exchange') ||
      perms.has('op.execute_cash_exchange')) &&
    perms.has('op.reconcile')
  ) {
    alerts.push({
      code: 'EXECUTE_AND_RECONCILE',
      label: 'Cumul Exécution + Rapprochement',
      description: "L'exécutant ne devrait pas rapprocher ses propres écritures.",
    });
  }
  if (perms.has('op.prepare_bordereau') && perms.has('op.confirm_handover')) {
    alerts.push({
      code: 'PREPARE_AND_CONFIRM_HANDOVER',
      label: 'Cumul Préparation + Confirmation remise',
      description: 'La préparation d’un bordereau et la confirmation de remise doivent être séparées.',
    });
  }

  return alerts;
}

