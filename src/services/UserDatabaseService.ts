import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, type LocalUserRecord } from '../lib/db';
import { auth, db as firestoreDb, isFirebaseConfigured } from '../lib/firebase';
import {
  buildFirestoreErrorInfo,
  handleFirestoreError,
  isFirestorePermissionDenied,
  OperationType,
} from '../lib/firestoreErrorHandler';
import { recordAuditLog } from './AuditService';
import { normalizeLoginEmail } from '../utils/authErrorMessages';
import type { Agency } from './AgencyService';
import type {
  AccountStatus,
  PublicRegistrationRole,
  RegistrationStatus,
  ServiceAssignment,
  UserCategory,
  UserFunction,
  UserRole,
} from '../types/auth';

export const USERS_COLLECTION = 'users';
export const LEGACY_LOCAL_USERS_KEY = 'ets_amani_local_managed_users';
export const PROTECTED_SYSTEM_ADMIN_UID = 'ENoolWWLMnSl0dCqYoEPKQFgcjM2';
export const PROTECTED_SYSTEM_ADMIN_EMAIL = 'etsamaniadmin@gmail.com';

export interface UserDatabaseQueryFilter {
  search?: string;
  role?: UserRole | 'all';
  category?: UserCategory | 'all';
  agencyId?: string | 'all' | 'unassigned';
  status?: AccountStatus | 'all';
  syncStatus?: LocalUserRecord['syncStatus'] | 'all';
  onlyLegacyUid?: boolean;
}

export interface UserDatabaseStats {
  total: number;
  active: number;
  pending: number;
  suspended: number;
  disabled: number;
  rejected: number;
  legacyUnlinkedCount: number;
  pendingSyncCount: number;
  syncedCount: number;
  multiAgencyCount: number;
  byRole: Record<UserRole, number>;
}

const ALL_ROLES: UserRole[] = [
  'administrateur_systeme',
  'directeur_general',
  'administrateur_agence',
  'agent',
  'abonne',
  'client',
];

const VALID_CATEGORIES: UserCategory[] = [
  'direction',
  'administrateur_agence',
  'agent',
  'abonne',
  'client',
];

const VALID_STATUSES: AccountStatus[] = [
  'pending',
  'approved',
  'active',
  'suspended',
  'disabled',
  'rejected',
];

export function isLegacyUidFormat(uid: string): boolean {
  return (
    uid.startsWith('user-') ||
    uid.startsWith('dg-') ||
    uid.startsWith('candidate-')
  );
}

export function isProtectedSystemAdmin(record: {
  uid?: string | null;
  email?: string | null;
  role?: string | null;
}): boolean {
  return (
    record.uid === PROTECTED_SYSTEM_ADMIN_UID ||
    (typeof record.email === 'string' &&
      record.email.trim().toLowerCase() === PROTECTED_SYSTEM_ADMIN_EMAIL) ||
    record.role === 'administrateur_systeme'
  );
}

export function normalizeTimestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  if (
    typeof value === 'object' &&
    value !== null &&
    'toMillis' in value &&
    typeof (value as { toMillis?: unknown }).toMillis === 'function'
  ) {
    try {
      return (value as { toMillis: () => number }).toMillis();
    } catch {
      return 0;
    }
  }
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    const seconds = (value as { seconds?: unknown }).seconds;
    if (typeof seconds === 'number' && Number.isFinite(seconds)) {
      return seconds * 1000;
    }
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

export function inferCategoryForRole(role: UserRole): UserCategory {
  switch (role) {
    case 'administrateur_systeme':
    case 'directeur_general':
      return 'direction';
    case 'administrateur_agence':
      return 'administrateur_agence';
    case 'agent':
      return 'agent';
    case 'abonne':
      return 'abonne';
    case 'client':
    default:
      return 'client';
  }
}

function clampString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

export function toLocalUserRecord(
  uid: string,
  raw: Record<string, unknown>,
  syncStatusOverride?: LocalUserRecord['syncStatus']
): LocalUserRecord {
  const rawRole = typeof raw.role === 'string' ? raw.role.trim().toLowerCase() : 'client';
  const role: UserRole = ALL_ROLES.includes(rawRole as UserRole)
    ? (rawRole as UserRole)
    : 'client';

  const rawCategory = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '';
  const category: UserCategory = VALID_CATEGORIES.includes(rawCategory as UserCategory)
    ? (rawCategory as UserCategory)
    : inferCategoryForRole(role);

  const rawStatus = typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : 'pending';
  const status: AccountStatus = VALID_STATUSES.includes(rawStatus as AccountStatus)
    ? (rawStatus as AccountStatus)
    : 'pending';

  const normalizedEmail =
    typeof raw.email === 'string' && raw.email.trim()
      ? normalizeLoginEmail(raw.email)
      : null;

  const createdAt = normalizeTimestampMs(raw.createdAt) || Date.now();
  const updatedAt = normalizeTimestampMs(raw.updatedAt) || createdAt;
  const syncStatus: LocalUserRecord['syncStatus'] =
    syncStatusOverride ||
    (raw.syncStatus === 'local' ||
    raw.syncStatus === 'pending' ||
    raw.syncStatus === 'synced' ||
    raw.syncStatus === 'error'
      ? raw.syncStatus
      : 'synced');

  return {
    uid: clampString(raw.uid, 128) || uid,
    displayName: clampString(raw.displayName, 140) || 'Utilisateur',
    email: normalizedEmail ? normalizedEmail.slice(0, 180) : null,
    phone: clampString(raw.phone, 40) ?? null,
    phoneNumber: clampString(raw.phoneNumber, 40) ?? null,
    photoURL: typeof raw.photoURL === 'string' && raw.photoURL ? raw.photoURL : null,
    category,
    role,
    function: typeof raw.function === 'string' && raw.function ? (raw.function as UserFunction) : undefined,
    functions: Array.isArray(raw.functions)
      ? raw.functions.filter((f): f is UserFunction => typeof f === 'string')
      : undefined,
    serviceAssignments: Array.isArray(raw.serviceAssignments)
      ? (raw.serviceAssignments as ServiceAssignment[])
      : undefined,
    multiServiceEnabled: raw.multiServiceEnabled === true,
    authorizedAgencyIds: Array.isArray(raw.authorizedAgencyIds)
      ? raw.authorizedAgencyIds.filter((a): a is string => typeof a === 'string')
      : undefined,
    mobilityScope:
      raw.mobilityScope === 'multi_agency' || raw.mobilityScope === 'single_agency'
        ? raw.mobilityScope
        : undefined,
    agencyId:
      typeof raw.agencyId === 'string' && raw.agencyId.trim()
        ? raw.agencyId.trim().slice(0, 128)
        : null,
    status,
    isApproved: raw.isApproved === true || status === 'active' || status === 'approved',
    registrationStatus:
      typeof raw.registrationStatus === 'string'
        ? (raw.registrationStatus as RegistrationStatus)
        : undefined,
    requestedRole:
      raw.requestedRole === 'client' || raw.requestedRole === 'abonne'
        ? (raw.requestedRole as PublicRegistrationRole)
        : undefined,
    permissions: Array.isArray(raw.permissions)
      ? raw.permissions.filter((p): p is string => typeof p === 'string')
      : [],
    lastName: clampString(raw.lastName, 80),
    postName: clampString(raw.postName, 80),
    firstName: clampString(raw.firstName, 80),
    gender: clampString(raw.gender, 20),
    dateOfBirth: clampString(raw.dateOfBirth, 32),
    placeOfBirth: clampString(raw.placeOfBirth, 120),
    avenue: clampString(raw.avenue, 120),
    neighborhood: clampString(raw.neighborhood, 120),
    commune: clampString(raw.commune, 120),
    province: clampString(raw.province, 120),
    nationality: clampString(raw.nationality, 80),
    profession: clampString(raw.profession, 120),
    identityDocument: clampString(raw.identityDocument, 160),
    notes: clampString(raw.notes, 1000),
    rejectionReason: clampString(raw.rejectionReason, 500),
    migratedFromLegacyUid: clampString(raw.migratedFromLegacyUid, 128),
    reviewedBy: clampString(raw.reviewedBy, 128),
    reviewedAt: normalizeTimestampMs(raw.reviewedAt) || undefined,
    approvedBy: clampString(raw.approvedBy, 128),
    approvedAt: normalizeTimestampMs(raw.approvedAt) || undefined,
    rejectedBy: clampString(raw.rejectedBy, 128),
    rejectedAt: normalizeTimestampMs(raw.rejectedAt) || undefined,
    createdBy: clampString(raw.createdBy, 128),
    syncStatus,
    lastSyncedAt: normalizeTimestampMs(raw.lastSyncedAt) || (syncStatus === 'synced' ? Date.now() : undefined),
    createdAt,
    updatedAt,
  };
}

let migrationCompleted = false;

export function resetUserDatabaseMigrationFlagForTests(): void {
  migrationCompleted = false;
}

/**
 * Migre de façon non destructive les profils stockés dans localStorage
 * (`ets_amani_local_managed_users` et `ets_amani_session_user`) vers la table Dexie `users`.
 */
export async function migrateLegacyLocalUsersToDexie(): Promise<number> {
  if (migrationCompleted) return 0;

  let migratedCount = 0;
  try {
    const candidates: Array<Record<string, unknown>> = [];

    if (typeof localStorage !== 'undefined') {
      const rawManaged = localStorage.getItem(LEGACY_LOCAL_USERS_KEY);
      if (rawManaged) {
        const parsed = JSON.parse(rawManaged);
        if (Array.isArray(parsed)) {
          parsed.forEach((item) => {
            if (item && typeof item === 'object' && typeof (item as { uid?: unknown }).uid === 'string') {
              candidates.push(item as Record<string, unknown>);
            }
          });
        }
      }

      const rawSession = localStorage.getItem('ets_amani_session_user');
      if (rawSession) {
        const parsedSession = JSON.parse(rawSession);
        if (
          parsedSession &&
          typeof parsedSession === 'object' &&
          typeof (parsedSession as { uid?: unknown }).uid === 'string'
        ) {
          candidates.push(parsedSession as Record<string, unknown>);
        }
      }
    }

    for (const raw of candidates) {
      const uid = String(raw.uid);
      const existing = await db.users.get(uid);
      if (!existing) {
        const record = toLocalUserRecord(uid, raw, 'local');
        await db.users.put(record);
        migratedCount++;
      }
    }
    migrationCompleted = true;
  } catch (err) {
    console.warn('[UserDatabase] Migration locale vers Dexie ignorée :', err);
  }
  return migratedCount;
}

export async function mirrorDexieUsersToLocalStorage(): Promise<void> {
  if (typeof localStorage === 'undefined') return;
  try {
    const all = await db.users.toArray();
    const sorted = [...all].sort((a, b) => a.displayName.localeCompare(b.displayName));
    localStorage.setItem(LEGACY_LOCAL_USERS_KEY, JSON.stringify(sorted));
  } catch {
    // Ignorer si quota localStorage atteint ; Dexie reste la source locale fiable
  }
}

export async function upsertLocalUserRecord(
  user:
    | (Omit<Partial<LocalUserRecord>, 'createdAt' | 'updatedAt'> & {
        uid: string;
        createdAt?: unknown;
        updatedAt?: unknown;
      })
    | (Record<string, unknown> & { uid: string }),
  syncStatus: LocalUserRecord['syncStatus'] = 'synced'
): Promise<LocalUserRecord> {
  await migrateLegacyLocalUsersToDexie();
  const existing = await db.users.get(user.uid);
  const merged = toLocalUserRecord(
    user.uid,
    {
      ...(existing || {}),
      ...user,
      updatedAt:
        typeof user.updatedAt === 'number' && Number.isFinite(user.updatedAt)
          ? user.updatedAt
          : Date.now(),
    } as Record<string, unknown>,
    syncStatus
  );
  await db.users.put(merged);
  await mirrorDexieUsersToLocalStorage();
  return merged;
}

export async function getLocalUserById(uid: string): Promise<LocalUserRecord | undefined> {
  await migrateLegacyLocalUsersToDexie();
  return db.users.get(uid);
}

export async function getAllLocalUsers(): Promise<LocalUserRecord[]> {
  await migrateLegacyLocalUsersToDexie();
  const rows = await db.users.toArray();
  return rows.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export function computeUserDatabaseStats(records: LocalUserRecord[]): UserDatabaseStats {
  const byRole: Record<UserRole, number> = {
    administrateur_systeme: 0,
    directeur_general: 0,
    administrateur_agence: 0,
    agent: 0,
    abonne: 0,
    client: 0,
  };

  let active = 0;
  let pending = 0;
  let suspended = 0;
  let disabled = 0;
  let rejected = 0;
  let legacyUnlinkedCount = 0;
  let pendingSyncCount = 0;
  let syncedCount = 0;
  let multiAgencyCount = 0;

  for (const r of records) {
    if (r.role in byRole) {
      byRole[r.role]++;
    }
    if (r.status === 'active' || r.status === 'approved') active++;
    else if (r.status === 'pending') pending++;
    else if (r.status === 'suspended') suspended++;
    else if (r.status === 'disabled') disabled++;
    else if (r.status === 'rejected') rejected++;

    if (isLegacyUidFormat(r.uid)) legacyUnlinkedCount++;
    if (r.syncStatus === 'pending' || r.syncStatus === 'local' || r.syncStatus === 'error') {
      pendingSyncCount++;
    } else if (r.syncStatus === 'synced') {
      syncedCount++;
    }
    if (r.mobilityScope === 'multi_agency' || (r.authorizedAgencyIds && r.authorizedAgencyIds.length > 1)) {
      multiAgencyCount++;
    }
  }

  return {
    total: records.length,
    active,
    pending,
    suspended,
    disabled,
    rejected,
    legacyUnlinkedCount,
    pendingSyncCount,
    syncedCount,
    multiAgencyCount,
    byRole,
  };
}

export async function queryUsersDatabase(filter: UserDatabaseQueryFilter = {}): Promise<{
  users: LocalUserRecord[];
  allCount: number;
  stats: UserDatabaseStats;
}> {
  const all = await getAllLocalUsers();
  const stats = computeUserDatabaseStats(all);

  const searchQ = (filter.search || '').trim().toLowerCase();

  const filtered = all.filter((u) => {
    if (filter.role && filter.role !== 'all' && u.role !== filter.role) return false;
    if (filter.category && filter.category !== 'all' && u.category !== filter.category) return false;
    if (filter.status && filter.status !== 'all') {
      if (filter.status === 'active') {
        if (u.status !== 'active' && u.status !== 'approved') return false;
      } else if (u.status !== filter.status) {
        return false;
      }
    }
    if (filter.syncStatus && filter.syncStatus !== 'all' && u.syncStatus !== filter.syncStatus) {
      return false;
    }
    if (filter.agencyId && filter.agencyId !== 'all') {
      if (filter.agencyId === 'unassigned') {
        if (u.agencyId) return false;
      } else if (u.agencyId !== filter.agencyId) {
        return false;
      }
    }
    if (filter.onlyLegacyUid && !isLegacyUidFormat(u.uid)) return false;

    if (!searchQ) return true;
    return (
      u.displayName.toLowerCase().includes(searchQ) ||
      u.uid.toLowerCase().includes(searchQ) ||
      (u.email || '').toLowerCase().includes(searchQ) ||
      (u.phone || '').toLowerCase().includes(searchQ) ||
      (u.firstName || '').toLowerCase().includes(searchQ) ||
      (u.lastName || '').toLowerCase().includes(searchQ) ||
      (u.commune || '').toLowerCase().includes(searchQ) ||
      (u.profession || '').toLowerCase().includes(searchQ) ||
      (u.agencyId || '').toLowerCase().includes(searchQ) ||
      u.role.toLowerCase().includes(searchQ)
    );
  });

  return {
    users: filtered,
    allCount: all.length,
    stats,
  };
}

/**
 * Synchronise la table locale Dexie `users` depuis Cloud Firestore `/users`.
 */
export async function syncUsersFromFirestore(options?: {
  throwOnPermissionDenied?: boolean;
}): Promise<{
  users: LocalUserRecord[];
  source: 'firestore' | 'dexie_cache';
  syncedAt: number | null;
}> {
  await migrateLegacyLocalUsersToDexie();

  if (!isFirebaseConfigured) {
    const local = await getAllLocalUsers();
    return { users: local, source: 'dexie_cache', syncedAt: null };
  }

  try {
    const snapshot = await getDocs(collection(firestoreDb, USERS_COLLECTION));
    const now = Date.now();

    for (const docSnap of snapshot.docs) {
      const data = docSnap.data() as Record<string, unknown>;
      const existing = await db.users.get(docSnap.id);
      const remoteUpdated = normalizeTimestampMs(data.updatedAt);

      if (existing && existing.syncStatus === 'pending' && existing.updatedAt > remoteUpdated) {
        continue;
      }

      const record = toLocalUserRecord(docSnap.id, data, 'synced');
      record.lastSyncedAt = now;
      await db.users.put(record);
    }

    await mirrorDexieUsersToLocalStorage();
    const merged = await getAllLocalUsers();
    return { users: merged, source: 'firestore', syncedAt: now };
  } catch (error) {
    if (isFirestorePermissionDenied(error)) {
      if (options?.throwOnPermissionDenied) {
        handleFirestoreError(error, OperationType.LIST, USERS_COLLECTION);
      }
      console.warn(
        '[UserDatabase] Permission Firestore refusée :',
        JSON.stringify(buildFirestoreErrorInfo(error, OperationType.LIST, USERS_COLLECTION))
      );
    } else {
      console.warn('[UserDatabase] Bascule sur la base locale Dexie :', error);
    }

    const local = await getAllLocalUsers();
    return { users: local, source: 'dexie_cache', syncedAt: null };
  }
}

/**
 * Abonnement temps réel sécurisé sur `/users` avec persistance automatique dans Dexie.
 * Ne s'attache que si l'utilisateur Firebase est authentifié.
 */
export function subscribeToUsersDatabase(
  onUpdate: (users: LocalUserRecord[]) => void,
  onError?: (errorInfo: ReturnType<typeof buildFirestoreErrorInfo>) => void
): Unsubscribe {
  if (!isFirebaseConfigured || !auth?.currentUser) {
    void getAllLocalUsers().then(onUpdate);
    return () => {};
  }

  const usersRef = collection(firestoreDb, USERS_COLLECTION);
  return onSnapshot(
    usersRef,
    async (snapshot) => {
      const now = Date.now();
      for (const docSnap of snapshot.docs) {
        const data = docSnap.data() as Record<string, unknown>;
        const existing = await db.users.get(docSnap.id);
        const remoteUpdated = normalizeTimestampMs(data.updatedAt);
        if (existing && existing.syncStatus === 'pending' && existing.updatedAt > remoteUpdated) {
          continue;
        }
        const record = toLocalUserRecord(docSnap.id, data, 'synced');
        record.lastSyncedAt = now;
        await db.users.put(record);
      }
      await mirrorDexieUsersToLocalStorage();
      const all = await getAllLocalUsers();
      onUpdate(all);
    },
    (error) => {
      const info = buildFirestoreErrorInfo(error, OperationType.LIST, USERS_COLLECTION);
      console.error('Firestore Error: ', JSON.stringify(info));
      onError?.(info);
    }
  );
}

export function sanitizeUserUpdatePayload(
  updates: Partial<LocalUserRecord>
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};

  if (updates.displayName !== undefined) {
    const clean = clampString(updates.displayName, 140);
    if (clean) payload.displayName = clean;
  }
  if (updates.email !== undefined) {
    payload.email =
      typeof updates.email === 'string' && updates.email.trim()
        ? normalizeLoginEmail(updates.email).slice(0, 180)
        : null;
  }
  if (updates.phone !== undefined) {
    payload.phone = clampString(updates.phone, 40) ?? null;
  }
  if (updates.photoURL !== undefined) {
    payload.photoURL = updates.photoURL || null;
  }
  if (updates.role !== undefined && ALL_ROLES.includes(updates.role)) {
    payload.role = updates.role;
    if (updates.category === undefined) {
      payload.category = inferCategoryForRole(updates.role);
    }
  }
  if (updates.category !== undefined && VALID_CATEGORIES.includes(updates.category)) {
    payload.category = updates.category;
  }
  if (updates.function !== undefined) {
    payload.function = updates.function || null;
  }
  if (updates.functions !== undefined) {
    payload.functions = Array.isArray(updates.functions) ? updates.functions : [];
  }
  if (updates.serviceAssignments !== undefined) {
    payload.serviceAssignments = Array.isArray(updates.serviceAssignments)
      ? updates.serviceAssignments
      : [];
  }
  if (updates.multiServiceEnabled !== undefined) {
    payload.multiServiceEnabled = updates.multiServiceEnabled === true;
  }
  if (updates.authorizedAgencyIds !== undefined) {
    payload.authorizedAgencyIds = Array.isArray(updates.authorizedAgencyIds)
      ? updates.authorizedAgencyIds
      : [];
  }
  if (updates.mobilityScope !== undefined) {
    payload.mobilityScope = updates.mobilityScope;
  }
  if (updates.agencyId !== undefined) {
    payload.agencyId =
      typeof updates.agencyId === 'string' && updates.agencyId.trim()
        ? updates.agencyId.trim().slice(0, 128)
        : null;
  }
  if (updates.status !== undefined && VALID_STATUSES.includes(updates.status)) {
    payload.status = updates.status;
    payload.isApproved = updates.status === 'active' || updates.status === 'approved';
  }
  if (updates.isApproved !== undefined && updates.status === undefined) {
    payload.isApproved = updates.isApproved === true;
  }
  if (updates.permissions !== undefined) {
    payload.permissions = Array.isArray(updates.permissions) ? updates.permissions : [];
  }
  if (updates.notes !== undefined) {
    payload.notes = typeof updates.notes === 'string' ? updates.notes.trim().slice(0, 1000) : '';
  }

  return payload;
}

export async function saveUserRecordChanges(
  targetUid: string,
  updates: Partial<LocalUserRecord>,
  actor: { uid: string; name: string; role: string },
  options?: { skipAudit?: boolean }
): Promise<LocalUserRecord> {
  await migrateLegacyLocalUsersToDexie();
  const existing = await db.users.get(targetUid);

  const sanitized = sanitizeUserUpdatePayload(updates);

  if (
    isProtectedSystemAdmin({
      uid: targetUid,
      email: existing?.email ?? (sanitized.email as string | null | undefined),
      role: existing?.role,
    })
  ) {
    if (sanitized.role && sanitized.role !== 'administrateur_systeme') {
      throw new Error(
        "Sécurité RBAC : Rétrogradation interdite pour l'Administrateur Système."
      );
    }
    if (
      sanitized.status === 'suspended' ||
      sanitized.status === 'disabled' ||
      sanitized.status === 'rejected'
    ) {
      throw new Error(
        "Sécurité RBAC Niveau 0 : Le compte officiel de l'Administrateur Système est protégé et ne peut pas être suspendu ou désactivé."
      );
    }
    if (sanitized.agencyId) {
      sanitized.agencyId = null;
    }
  }

  let syncState: LocalUserRecord['syncStatus'] = 'synced';
  let syncedRemote = false;

  if (isFirebaseConfigured) {
    try {
      const ref = doc(firestoreDb, USERS_COLLECTION, targetUid);
      await updateDoc(ref, {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });

      if (sanitized.displayName || sanitized.status) {
        const dgConfigRef = doc(firestoreDb, 'system', 'directorGeneral');
        const dgSnap = await getDoc(dgConfigRef);
        if (dgSnap.exists() && dgSnap.data()?.uid === targetUid) {
          await updateDoc(dgConfigRef, {
            ...(sanitized.displayName ? { displayName: sanitized.displayName } : {}),
            ...(sanitized.status ? { status: sanitized.status } : {}),
            updatedBy: actor.uid,
            updatedAt: serverTimestamp(),
          });
        }
      }
      syncedRemote = true;
    } catch (error) {
      if (isFirestorePermissionDenied(error)) {
        handleFirestoreError(error, OperationType.UPDATE, `${USERS_COLLECTION}/${targetUid}`);
      }
      syncState = 'pending';
      await db.syncQueue.add({
        entity: 'user',
        entityId: targetUid,
        operation: 'update',
        attempts: 0,
        lastError: error instanceof Error ? error.message : 'Mode hors-ligne',
        status: 'pending',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
  } else {
    syncState = 'local';
  }

  const now = Date.now();
  const nextRecord = toLocalUserRecord(
    targetUid,
    {
      ...(existing || {}),
      ...sanitized,
      uid: targetUid,
      updatedAt: now,
      ...(syncedRemote ? { lastSyncedAt: now } : {}),
    } as Record<string, unknown>,
    syncState
  );

  await db.users.put(nextRecord);
  await mirrorDexieUsersToLocalStorage();

  if (!options?.skipAudit) {
    await recordAuditLog({
      action: 'Mise à jour dossier utilisateur (BDD)',
      category: 'rbac',
      severity: 'info',
      details: `Mise à jour de ${nextRecord.displayName} (${targetUid}) — statut: ${nextRecord.status}, rôle: ${nextRecord.role}.`,
      actorName: actor.name,
      actorRole: actor.role,
      actorUid: actor.uid,
    });
  }

  return nextRecord;
}

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildUsersCsvContent(
  users: LocalUserRecord[],
  agencies: Agency[] = []
): string {
  const agencyMap = new Map(agencies.map((a) => [a.id, a.name]));
  const headers = [
    'UID',
    'NomComplet',
    'Email',
    'Telephone',
    'Role',
    'Categorie',
    'Fonction',
    'AgenceID',
    'AgenceNom',
    'Statut',
    'Approuve',
    'Inscription',
    'SynchroBDD',
    'Province',
    'Commune',
    'Profession',
    'MisAJourLe',
  ];

  const rows = users.map((u) => [
    u.uid,
    u.displayName,
    u.email || '',
    u.phone || u.phoneNumber || '',
    u.role,
    u.category,
    u.function || '',
    u.agencyId || '',
    u.agencyId ? agencyMap.get(u.agencyId) || u.agencyId : 'Globale',
    u.status,
    u.isApproved ? 'Oui' : 'Non',
    u.registrationStatus || '',
    u.syncStatus,
    u.province || '',
    u.commune || '',
    u.profession || '',
    u.updatedAt ? new Date(u.updatedAt).toISOString() : '',
  ]);

  return [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(';'))
    .join('\n');
}

export function buildUsersJsonContent(users: LocalUserRecord[]): string {
  const safeUsers = users.map((u) => ({
    uid: u.uid,
    displayName: u.displayName,
    email: u.email || null,
    phone: u.phone || u.phoneNumber || null,
    role: u.role,
    category: u.category,
    function: u.function || null,
    functions: u.functions || [],
    agencyId: u.agencyId || null,
    authorizedAgencyIds: u.authorizedAgencyIds || [],
    mobilityScope: u.mobilityScope || 'single_agency',
    status: u.status,
    isApproved: u.isApproved,
    registrationStatus: u.registrationStatus || null,
    permissions: u.permissions || [],
    province: u.province || null,
    commune: u.commune || null,
    profession: u.profession || null,
    syncStatus: u.syncStatus,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  }));
  return JSON.stringify(safeUsers, null, 2);
}
