import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { createUserWithEmailAndPassword } from 'firebase/auth';
import { db as dexieDb } from '../lib/db';
import { db, isFirebaseConfigured, runWithSecondaryAuth } from '../lib/firebase';
import { recordAuditLog } from './AuditService';
import { appointDirectorGeneral as appointDgCore } from './DirectorGeneralService';
import { classifyAndMapAuthError, normalizeLoginEmail } from '../utils/authErrorMessages';
import {
  getAllLocalUsers,
  mirrorDexieUsersToLocalStorage,
  saveUserRecordChanges,
  toLocalUserRecord,
  upsertLocalUserRecord,
} from './UserDatabaseService';
import type {
  AccountStatus,
  PublicRegistrationRole,
  RegistrationStatus,
  ServiceAssignment,
  UserCategory,
  UserFunction,
  UserRole,
} from '../types/auth';

const USERS_COLLECTION = 'users';
const LOCAL_USERS_KEY = 'ets_amani_local_managed_users';

export const DG_CANONICAL_PERMISSIONS = [
  '*',
  'users.read',
  'users.manage',
  'registrations.validate',
  'agencies.manage',
  'transactions.manage',
  'billetage.access',
  'reports.manage',
  'commissions.manage',
  'audit.read',
  'internal_numbers.manage',
  'notifications.manage',
  'communication.manage',
];

export const AGENCY_ADMIN_CANONICAL_PERMISSIONS = [
  'users.read',
  'users.manage',
  'transactions.manage',
  'billetage.access',
  'reports.manage',
  'commissions.manage',
  'notifications.manage',
  'communication.manage',
  'agency_read',
  'agency_write',
  'operations_read',
  'operations_write',
  'billetage_read',
  'billetage_write',
];

export const AGENT_CANONICAL_PERMISSIONS = [
  'users.read',
  'transactions.manage',
  'billetage.access',
  'operations_create',
  'operations_read',
  'billetage_create',
  'billetage_read',
];

export interface ManagedUser {
  uid: string;
  displayName: string;
  email?: string | null;
  phone?: string | null;
  phoneNumber?: string | null;
  photoURL?: string | null;
  category: UserCategory;
  role: UserRole;
  function?: UserFunction;
  functions?: UserFunction[];
  serviceAssignments?: ServiceAssignment[];
  multiServiceEnabled?: boolean;
  authorizedAgencyIds?: string[];
  mobilityScope?: 'single_agency' | 'multi_agency';
  agencyId?: string | null;
  status: AccountStatus;
  isApproved: boolean;
  registrationStatus?: RegistrationStatus;
  requestedRole?: PublicRegistrationRole;
  permissions: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
  notes?: string;
  rejectionReason?: string;
}

export function isLegacyUnlinkedUid(uid: string): boolean {
  return (
    uid.startsWith('user-') ||
    uid.startsWith('dg-') ||
    uid.startsWith('candidate-')
  );
}

function getLocalManagedUsers(): ManagedUser[] {
  try {
    const raw = localStorage.getItem(LOCAL_USERS_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {
    // ignore
  }
  return [];
}

function saveLocalManagedUser(user: ManagedUser): void {
  try {
    const list = getLocalManagedUsers();
    const index = list.findIndex((u) => u.uid === user.uid);
    if (index >= 0) {
      list[index] = user;
    } else {
      list.unshift(user);
    }
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

function toManagedUser(raw: ReturnType<typeof toLocalUserRecord>): ManagedUser {
  return {
    uid: raw.uid,
    displayName: raw.displayName,
    email: raw.email ?? null,
    phone: raw.phone ?? null,
    phoneNumber: raw.phoneNumber ?? null,
    photoURL: raw.photoURL ?? null,
    category: raw.category,
    role: raw.role,
    function: raw.function,
    functions: raw.functions,
    serviceAssignments: raw.serviceAssignments,
    multiServiceEnabled: raw.multiServiceEnabled,
    authorizedAgencyIds: raw.authorizedAgencyIds,
    mobilityScope: raw.mobilityScope,
    agencyId: raw.agencyId ?? null,
    status: raw.status,
    isApproved: raw.isApproved,
    registrationStatus: raw.registrationStatus,
    requestedRole: raw.requestedRole,
    permissions:
      raw.role === 'administrateur_agence'
        ? raw.permissions.filter((p) => p !== 'registrations.validate')
        : raw.permissions,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    notes: raw.notes,
    rejectionReason: raw.rejectionReason,
  };
}

export async function getAllSystemUsers(): Promise<ManagedUser[]> {
  const usersMap = new Map<string, ManagedUser>();

  try {
    if (isFirebaseConfigured) {
      const usersReference = collection(db, USERS_COLLECTION);
      const snapshot = await getDocs(usersReference);
      if (!snapshot.empty) {
        const now = Date.now();
        for (const docSnap of snapshot.docs) {
          const data = docSnap.data();
          const role = (data.role || 'client') as UserRole;
          const rawPerms: string[] = Array.isArray(data.permissions) ? data.permissions : [];
          let mergedPerms = rawPerms;
          if (role === 'directeur_general') {
            mergedPerms = Array.from(new Set([...rawPerms, ...DG_CANONICAL_PERMISSIONS]));
          } else if (role === 'administrateur_agence') {
            const sanitizedRaw = rawPerms.filter((p) => p !== 'registrations.validate');
            mergedPerms = Array.from(new Set([...sanitizedRaw, ...AGENCY_ADMIN_CANONICAL_PERMISSIONS]));
          } else if (role === 'agent') {
            mergedPerms = Array.from(new Set([...rawPerms, ...AGENT_CANONICAL_PERMISSIONS]));
          }

          if (
            ((role === 'directeur_general' || role === 'administrateur_agence' || role === 'agent') &&
              !rawPerms.includes('users.read')) ||
            (role === 'administrateur_agence' && rawPerms.includes('registrations.validate'))
          ) {
            void updateDoc(doc(db, USERS_COLLECTION, docSnap.id), {
              permissions: mergedPerms,
            }).catch(() => {});
          }

          const localRecord = toLocalUserRecord(
            docSnap.id,
            {
              ...data,
              role,
              permissions: mergedPerms,
              lastSyncedAt: now,
            },
            'synced'
          );
          await dexieDb.users.put(localRecord).catch(() => {});

          const userItem = toManagedUser(localRecord);
          usersMap.set(userItem.uid, userItem);
        }

        const authoritativeList = Array.from(usersMap.values()).sort((a, b) =>
          a.displayName.localeCompare(b.displayName)
        );

        await mirrorDexieUsersToLocalStorage().catch(() => {});
        return authoritativeList;
      }
    }
  } catch (error) {
    console.warn('Ets AMANI - Utilisation de la base locale Dexie pour les utilisateurs:', error);
  }

  const localDexieUsers = await getAllLocalUsers().catch(() => []);
  if (localDexieUsers.length > 0) {
    localDexieUsers.forEach((u) => {
      usersMap.set(u.uid, toManagedUser(u));
    });
  } else {
    getLocalManagedUsers().forEach((u) => {
      usersMap.set(u.uid, u);
    });
  }

  return Array.from(usersMap.values()).sort((a, b) => {
    return a.displayName.localeCompare(b.displayName);
  });
}

export async function updateManagedUserStatus(
  targetUid: string,
  newStatus: AccountStatus,
  actor: { uid: string; name: string; role: string },
  reason?: string,
): Promise<void> {
  const localList = getLocalManagedUsers();
  const existingTarget = localList.find((u) => u.uid === targetUid);

  if (
    targetUid === 'ENoolWWLMnSl0dCqYoEPKQFgcjM2' ||
    existingTarget?.email?.toLowerCase() === 'etsamaniadmin@gmail.com' ||
    existingTarget?.role === 'administrateur_systeme'
  ) {
    if (newStatus === 'suspended' || newStatus === 'disabled' || newStatus === 'rejected') {
      throw new Error(
        "Sécurité RBAC Niveau 0 : Le compte officiel de l'Administrateur Système (etsamaniadmin@gmail.com) est protégé et ne peut pas être suspendu ou désactivé."
      );
    }
  }

  const isApproved = newStatus === 'active';

  await saveUserRecordChanges(
    targetUid,
    {
      status: newStatus,
      isApproved,
      ...(reason ? { notes: reason } : {}),
    },
    actor,
    { skipAudit: true }
  );

  if (existingTarget) {
    existingTarget.status = newStatus;
    existingTarget.isApproved = isApproved;
    if (reason) existingTarget.notes = reason;
    saveLocalManagedUser(existingTarget);
  }

  await recordAuditLog({
    action: `Changement de statut utilisateur: ${newStatus}`,
    category: 'rbac',
    severity: newStatus === 'disabled' || newStatus === 'suspended' ? 'warning' : 'info',
    details: `Le statut de l utilisateur ${targetUid} a été modifié vers '${newStatus}'. ${reason ? `Motif: ${reason}` : ''}`,
    actorName: actor.name,
    actorRole: actor.role,
    actorUid: actor.uid,
  });
}

export async function updateManagedUserProfile(
  targetUid: string,
  updates: Partial<ManagedUser>,
  actor: { uid: string; name: string; role: string },
): Promise<void> {
  const localList = getLocalManagedUsers();
  const existing = localList.find((u) => u.uid === targetUid);

  if (
    targetUid === 'ENoolWWLMnSl0dCqYoEPKQFgcjM2' ||
    existing?.email?.toLowerCase() === 'etsamaniadmin@gmail.com' ||
    existing?.role === 'administrateur_systeme'
  ) {
    if (updates.role && updates.role !== 'administrateur_systeme') {
      throw new Error(
        "Sécurité RBAC : Rétrogradation interdite pour l'Administrateur Système."
      );
    }
    // L'administrateur système a toujours un accès global (agencyId: null)
    if (updates.agencyId) {
      updates.agencyId = null;
    }
  }

  await saveUserRecordChanges(
    targetUid,
    updates as Partial<ReturnType<typeof toLocalUserRecord>>,
    actor,
    { skipAudit: true }
  );

  if (existing) {
    Object.assign(existing, updates);
    saveLocalManagedUser(existing);
  }

  await recordAuditLog({
    action: 'Modification profil utilisateur',
    category: 'rbac',
    severity: 'info',
    details: `Mise à jour des informations de l'utilisateur ${targetUid} (${updates.displayName || 'Profil'}).`,
    actorName: actor.name,
    actorRole: actor.role,
    actorUid: actor.uid,
  });
}

export async function appointDirectorGeneral(
  params: {
    uid?: string;
    displayName: string;
    email: string;
    phone?: string;
    password?: string;
  },
  actor: { uid: string; name: string; role: string },
  previousDgUid?: string,
): Promise<ManagedUser> {
  const normalizedEmail = normalizeLoginEmail(params.email || '');
  const dgRecord = await appointDgCore(
    { ...params, email: normalizedEmail },
    actor,
    previousDgUid
  );

  const dgUser: ManagedUser = {
    uid: dgRecord.uid,
    displayName: dgRecord.displayName || params.displayName.trim(),
    email: dgRecord.email || normalizedEmail,
    phone: dgRecord.phone || params.phone?.trim() || null,
    category: 'direction',
    role: 'directeur_general',
    status: 'active',
    isApproved: true,
    registrationStatus: 'approved',
    permissions: DG_CANONICAL_PERMISSIONS,
    createdAt: dgRecord.appointedAt || Date.now(),
    updatedAt: Date.now(),
  };

  await upsertLocalUserRecord(dgUser, 'synced').catch(() => {});
  saveLocalManagedUser(dgUser);
  return dgUser;
}

export async function createAdministrativeUser(
  params: {
    displayName: string;
    email: string;
    phone?: string;
    role: UserRole;
    category: UserCategory;
    agencyId?: string | null;
    function?: UserFunction;
    password?: string;
    uid?: string;
  },
  actor: { uid: string; name: string; role: string },
): Promise<ManagedUser> {
  if (params.role === 'administrateur_systeme') {
    throw new Error(
      "Sécurité RBAC : le rôle d'Administrateur Système ne peut pas être attribué via la création de compte."
    );
  }

  const normalizedEmail = normalizeLoginEmail(params.email || '');
  if (!normalizedEmail) {
    throw new Error("L'adresse email est obligatoire pour créer un compte utilisateur.");
  }

  if (params.role === 'directeur_general') {
    return appointDirectorGeneral(
      {
        uid: params.uid,
        displayName: params.displayName,
        email: normalizedEmail,
        phone: params.phone,
        password: params.password,
      },
      actor
    );
  }

  let newUid = params.uid?.trim() || '';

  if (!newUid) {
    if (!params.password || params.password.length < 6) {
      throw new Error(
        'Un mot de passe initial d’au moins 6 caractères est obligatoire pour créer le compte multi-appareils.'
      );
    }

    if (!isFirebaseConfigured) {
      throw new Error(
        'Configuration Firebase requise pour créer un compte utilisateur accessible sur plusieurs appareils.'
      );
    }

    try {
      newUid = await runWithSecondaryAuth('AuthCreateUser', async (secondaryAuth) => {
        const cred = await createUserWithEmailAndPassword(
          secondaryAuth,
          normalizedEmail,
          params.password!
        );
        return cred.user.uid;
      });
    } catch (err) {
      const mapped = classifyAndMapAuthError(err, { phase: 'admin_create' });
      throw new Error(mapped.message);
    }
  }

  const permissions =
    params.role === 'administrateur_agence'
      ? AGENCY_ADMIN_CANONICAL_PERMISSIONS
      : params.role === 'agent'
        ? AGENT_CANONICAL_PERMISSIONS
        : [];

  const resolvedFunction: UserFunction | undefined =
    params.role === 'agent' ? params.function || 'guichetier' : undefined;

  const newUser: ManagedUser = {
    uid: newUid,
    displayName: params.displayName.trim(),
    email: normalizedEmail,
    phone: params.phone?.trim() || null,
    category: params.category,
    role: params.role,
    ...(resolvedFunction ? { function: resolvedFunction } : {}),
    agencyId: params.agencyId || null,
    status: 'active',
    isApproved: true,
    registrationStatus: 'approved',
    permissions,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  try {
    const userDocRef = doc(db, USERS_COLLECTION, newUid);
    await setDoc(
      userDocRef,
      {
        ...newUser,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch (error) {
    const mapped = classifyAndMapAuthError(error, { phase: 'profile' });
    throw new Error(
      `Le compte Auth a été créé (UID ${newUid}), mais l'enregistrement du profil Firestore a échoué : ${mapped.message}`
    );
  }

  await upsertLocalUserRecord(newUser, 'synced').catch(() => {});
  saveLocalManagedUser(newUser);

  await recordAuditLog({
    action: `Création compte administratif (${params.role})`,
    category: 'rbac',
    severity: 'info',
    details: `Création du compte ${params.displayName.trim()} (${params.role}) avec affectation agence ${params.agencyId || 'globale'}.`,
    actorName: actor.name,
    actorRole: actor.role,
    actorUid: actor.uid,
  });

  return newUser;
}

/**
 * Migration non destructive d'un ancien document Firestore/local avec ID synthétique
 * (`user-...`, `dg-...`, `candidate-...`) vers l'UID réel Firebase Authentication.
 */
export async function reconcileLegacyUserUid(
  legacyDocId: string,
  realFirebaseUid: string,
  actor: { uid: string; name: string; role: string }
): Promise<ManagedUser> {
  const cleanLegacyId = legacyDocId.trim();
  const cleanRealUid = realFirebaseUid.trim();

  if (!cleanLegacyId || !cleanRealUid) {
    throw new Error('Identifiant hérité et UID Firebase réel obligatoires.');
  }
  if (isLegacyUnlinkedUid(cleanRealUid)) {
    throw new Error("L'UID cible doit être un UID Firebase Authentication valide.");
  }
  if (cleanLegacyId === cleanRealUid) {
    throw new Error("L'UID cible est identique à l'identifiant actuel.");
  }

  const legacyRef = doc(db, USERS_COLLECTION, cleanLegacyId);
  const legacySnap = await getDoc(legacyRef);
  const localLegacy = getLocalManagedUsers().find((u) => u.uid === cleanLegacyId);

  if (!legacySnap.exists() && !localLegacy) {
    throw new Error(`Profil hérité "${cleanLegacyId}" introuvable.`);
  }

  const rawSource = (legacySnap.exists() ? legacySnap.data() : localLegacy) as Record<string, unknown>;
  const role = (rawSource.role || 'client') as UserRole;
  const email =
    typeof rawSource.email === 'string' && rawSource.email
      ? normalizeLoginEmail(rawSource.email)
      : null;

  const migratedDoc: Record<string, unknown> = {
    ...rawSource,
    uid: cleanRealUid,
    ...(email ? { email } : {}),
    migratedFromLegacyUid: cleanLegacyId,
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(db, USERS_COLLECTION, cleanRealUid), migratedDoc, { merge: true });

  if (legacySnap.exists()) {
    await updateDoc(legacyRef, {
      status: 'disabled' as AccountStatus,
      isApproved: false,
      notes: `Migré de manière non destructive vers UID Firebase ${cleanRealUid} par ${actor.name}`,
      updatedAt: serverTimestamp(),
    });
  }

  if (role === 'directeur_general') {
    const dgRef = doc(db, 'system', 'directorGeneral');
    const dgSnap = await getDoc(dgRef);
    if (dgSnap.exists() && dgSnap.data()?.uid === cleanLegacyId) {
      await updateDoc(dgRef, {
        uid: cleanRealUid,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    }
  }

  const nextLocalList = getLocalManagedUsers().filter((u) => u.uid !== cleanLegacyId);
  try {
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(nextLocalList));
  } catch {
    // ignore
  }
  await dexieDb.users.delete(cleanLegacyId).catch(() => {});

  await recordAuditLog({
    action: 'RECONCILIATION_UID_FIREBASE',
    category: 'rbac',
    severity: 'warning',
    details: `Réconciliation non destructive du profil hérité ${cleanLegacyId} vers l'UID Firebase ${cleanRealUid}.`,
    actorName: actor.name,
    actorRole: actor.role,
    actorUid: actor.uid,
  });

  const refreshed = await getDoc(doc(db, USERS_COLLECTION, cleanRealUid));
  const data = (refreshed.exists() ? refreshed.data() : migratedDoc) as Record<string, unknown>;
  const reconciledRecord = toLocalUserRecord(cleanRealUid, data, 'synced');
  await upsertLocalUserRecord(reconciledRecord, 'synced').catch(() => {});
  return {
    uid: cleanRealUid,
    displayName: typeof data.displayName === 'string' ? data.displayName : 'Utilisateur',
    email,
    phone: typeof data.phone === 'string' ? data.phone : null,
    photoURL: typeof data.photoURL === 'string' ? data.photoURL : null,
    category: (data.category as UserCategory) || 'client',
    role,
    function: data.function as UserFunction | undefined,
    functions: Array.isArray(data.functions) ? (data.functions as UserFunction[]) : undefined,
    serviceAssignments: Array.isArray(data.serviceAssignments)
      ? (data.serviceAssignments as ServiceAssignment[])
      : undefined,
    multiServiceEnabled: data.multiServiceEnabled === true,
    agencyId: typeof data.agencyId === 'string' ? data.agencyId : null,
    status: (data.status as AccountStatus) || 'active',
    isApproved: data.isApproved === true,
    permissions: Array.isArray(data.permissions) ? (data.permissions as string[]) : [],
    createdAt: data.createdAt || Date.now(),
    updatedAt: Date.now(),
  };
}
