import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, type LocalAgencyRecord } from '../lib/db';
import { auth, db as firestoreDb, isFirebaseConfigured } from '../lib/firebase';
import {
  buildFirestoreErrorInfo,
  handleFirestoreError,
  isFirestorePermissionDenied,
  OperationType,
} from '../lib/firestoreErrorHandler';
import { recordAuditLog } from './AuditService';
import { normalizeTimestampMs } from './UserDatabaseService';

export const AGENCIES_COLLECTION = 'agencies';
export const LEGACY_AGENCIES_CACHE_KEY = 'ets_amani_agencies_cache';

export type AgencyStatus = 'active' | 'inactive' | 'suspended';

export interface AgencyDatabaseQueryFilter {
  search?: string;
  status?: AgencyStatus | 'all';
  city?: string | 'all';
  managerState?: 'all' | 'assigned' | 'unassigned';
  syncStatus?: LocalAgencyRecord['syncStatus'] | 'all';
}

export interface AgencyDatabaseStats {
  total: number;
  active: number;
  suspended: number;
  inactive: number;
  withoutManagerCount: number;
  pendingSyncCount: number;
  syncedCount: number;
  cities: string[];
  totalCities: number;
}

export interface AgencyActor {
  uid: string;
  name: string;
  role: string;
}

export interface CreateAgencyRecordInput {
  id?: string;
  name: string;
  code?: string;
  city?: string;
  country?: string;
  address?: string;
  phone?: string;
  email?: string;
  observations?: string;
  managerId?: string | null;
  managerName?: string | null;
  vaultCapUSD?: number | null;
  vaultCapCDF?: number | null;
  operatingHours?: string;
  securityTier?: 'standard' | 'high_volume' | 'hub';
  status?: AgencyStatus;
  actor?: AgencyActor;
}

const VALID_STATUSES: AgencyStatus[] = ['active', 'inactive', 'suspended'];

function clampString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

function normalizeAgencyCode(rawCode: unknown, fallbackName: string): string {
  if (typeof rawCode === 'string' && rawCode.trim()) {
    return rawCode.trim().toUpperCase().slice(0, 32);
  }
  const prefix =
    fallbackName
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase() || 'AGN';
  return `${prefix}-${String(Date.now()).slice(-3)}`;
}

export function buildAgencyId(code: string, explicitId?: string): string {
  const cleanExplicit = clampString(explicitId, 128);
  if (cleanExplicit && /^[a-zA-Z0-9_\-]+$/.test(cleanExplicit)) {
    return cleanExplicit;
  }
  const slug = code
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `agency-${slug || 'site'}-${Date.now().toString(36).slice(-4)}`;
}

export function toLocalAgencyRecord(
  id: string,
  raw: Record<string, unknown>,
  syncStatusOverride?: LocalAgencyRecord['syncStatus']
): LocalAgencyRecord {
  const name =
    clampString(raw.name, 140) ||
    clampString(raw.nom, 140) ||
    clampString(raw.agencyName, 140) ||
    `Agence ${id}`;

  const code = normalizeAgencyCode(raw.code, name);
  const rawStatus =
    typeof raw.status === 'string' ? raw.status.trim().toLowerCase() : 'active';
  const status: AgencyStatus = VALID_STATUSES.includes(rawStatus as AgencyStatus)
    ? (rawStatus as AgencyStatus)
    : 'active';

  const createdAt = normalizeTimestampMs(raw.createdAt) || Date.now();
  const updatedAt = normalizeTimestampMs(raw.updatedAt) || createdAt;
  const syncStatus: LocalAgencyRecord['syncStatus'] =
    syncStatusOverride ||
    (raw.syncStatus === 'local' ||
    raw.syncStatus === 'pending' ||
    raw.syncStatus === 'synced' ||
    raw.syncStatus === 'error'
      ? raw.syncStatus
      : 'synced');

  const parsePositiveCap = (val: unknown): number | null => {
    if (val === null || val === undefined || val === '') return null;
    const num = Number(val);
    return Number.isFinite(num) && num >= 0 ? num : null;
  };
  const rawTier = typeof raw.securityTier === 'string' ? raw.securityTier : '';
  const securityTier: LocalAgencyRecord['securityTier'] =
    rawTier === 'high_volume' || rawTier === 'hub' || rawTier === 'standard'
      ? rawTier
      : 'standard';

  return {
    id: clampString(raw.id, 128) || id,
    name,
    code,
    city: clampString(raw.city ?? raw.ville, 100),
    country: clampString(raw.country, 80) || 'RDC',
    address: clampString(raw.address, 240),
    phone: clampString(raw.phone, 40),
    email:
      typeof raw.email === 'string' && raw.email.trim()
        ? raw.email.trim().toLowerCase().slice(0, 180)
        : undefined,
    observations: clampString(raw.observations, 1000),
    managerId: clampString(raw.managerId, 128) ?? null,
    managerName: clampString(raw.managerName, 140) ?? null,
    vaultCapUSD: parsePositiveCap(raw.vaultCapUSD),
    vaultCapCDF: parsePositiveCap(raw.vaultCapCDF),
    operatingHours: clampString(raw.operatingHours, 100) || '07h30 - 17h30',
    securityTier,
    status,
    syncStatus,
    lastSyncedAt:
      normalizeTimestampMs(raw.lastSyncedAt) ||
      (syncStatus === 'synced' ? Date.now() : undefined),
    createdAt,
    updatedAt,
  };
}

let agencyMigrationCompleted = false;

export function resetAgencyDatabaseMigrationFlagForTests(): void {
  agencyMigrationCompleted = false;
}

/**
 * Migre de façon non destructive le cache localStorage (`ets_amani_agencies_cache`)
 * vers la table structurée Dexie `agencies`.
 */
export async function migrateLegacyAgenciesCacheToDexie(): Promise<number> {
  if (agencyMigrationCompleted) return 0;

  let migratedCount = 0;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(LEGACY_AGENCIES_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (
              item &&
              typeof item === 'object' &&
              typeof (item as { id?: unknown }).id === 'string'
            ) {
              const id = String((item as { id: string }).id).trim();
              if (!id) continue;
              const existing = await db.agencies.get(id);
              if (!existing) {
                const record = toLocalAgencyRecord(
                  id,
                  item as Record<string, unknown>,
                  'local'
                );
                await db.agencies.put(record);
                migratedCount++;
              }
            }
          }
        }
      }
    }
    agencyMigrationCompleted = true;
  } catch (err) {
    console.warn('[AgencyDatabase] Migration locale vers Dexie ignorée :', err);
  }
  return migratedCount;
}

export async function mirrorDexieAgenciesToLocalStorage(): Promise<void> {
  if (typeof localStorage === 'undefined') return;
  try {
    const all = await db.agencies.toArray();
    const sorted = [...all].sort((a, b) => a.name.localeCompare(b.name));
    localStorage.setItem(LEGACY_AGENCIES_CACHE_KEY, JSON.stringify(sorted));
  } catch {
    // Dexie reste la source locale fiable si quota localStorage atteint
  }
}

export async function upsertLocalAgencyRecord(
  agency:
    | (Omit<Partial<LocalAgencyRecord>, 'createdAt' | 'updatedAt'> & {
        id: string;
        createdAt?: unknown;
        updatedAt?: unknown;
      })
    | (Record<string, unknown> & { id: string }),
  syncStatus: LocalAgencyRecord['syncStatus'] = 'synced'
): Promise<LocalAgencyRecord> {
  await migrateLegacyAgenciesCacheToDexie();
  const existing = await db.agencies.get(agency.id);
  const merged = toLocalAgencyRecord(
    agency.id,
    {
      ...(existing || {}),
      ...agency,
      updatedAt:
        typeof agency.updatedAt === 'number' && Number.isFinite(agency.updatedAt)
          ? agency.updatedAt
          : Date.now(),
    } as Record<string, unknown>,
    syncStatus
  );
  await db.agencies.put(merged);
  await mirrorDexieAgenciesToLocalStorage();
  return merged;
}

export async function getLocalAgencyById(
  agencyId: string
): Promise<LocalAgencyRecord | undefined> {
  await migrateLegacyAgenciesCacheToDexie();
  return db.agencies.get(agencyId.trim());
}

export async function getAllLocalAgencies(): Promise<LocalAgencyRecord[]> {
  await migrateLegacyAgenciesCacheToDexie();
  const rows = await db.agencies.toArray();
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Vérifie qu'une agence connue dans le référentiel local est bien active
 * avant d'autoriser le démarrage d'une nouvelle opération ou session de caisse.
 */
export async function assertAgencyIsOperational(agencyId?: string | null): Promise<void> {
  if (!agencyId || !agencyId.trim() || agencyId === 'siege' || agencyId === 'general') {
    return;
  }
  const agency = await db.agencies.get(agencyId.trim());
  if (!agency) return;
  if (agency.status === 'suspended' || agency.status === 'inactive') {
    throw new Error(
      `Opération bloquée : l'agence « ${agency.name} » est actuellement ${agency.status === 'suspended' ? 'suspendue' : 'inactive'}.`
    );
  }
}

export function computeAgencyDatabaseStats(
  records: LocalAgencyRecord[]
): AgencyDatabaseStats {
  let active = 0;
  let suspended = 0;
  let inactive = 0;
  let withoutManagerCount = 0;
  let pendingSyncCount = 0;
  let syncedCount = 0;
  const citySet = new Set<string>();

  for (const r of records) {
    if (r.status === 'active') active++;
    else if (r.status === 'suspended') suspended++;
    else if (r.status === 'inactive') inactive++;

    if (!r.managerId) withoutManagerCount++;

    if (
      r.syncStatus === 'pending' ||
      r.syncStatus === 'local' ||
      r.syncStatus === 'error'
    ) {
      pendingSyncCount++;
    } else if (r.syncStatus === 'synced') {
      syncedCount++;
    }

    if (r.city && r.city.trim()) {
      citySet.add(r.city.trim());
    }
  }

  const cities = Array.from(citySet).sort((a, b) => a.localeCompare(b));
  return {
    total: records.length,
    active,
    suspended,
    inactive,
    withoutManagerCount,
    pendingSyncCount,
    syncedCount,
    cities,
    totalCities: cities.length,
  };
}

export async function queryAgenciesDatabase(
  filter: AgencyDatabaseQueryFilter = {}
): Promise<{
  agencies: LocalAgencyRecord[];
  allCount: number;
  stats: AgencyDatabaseStats;
}> {
  const all = await getAllLocalAgencies();
  const stats = computeAgencyDatabaseStats(all);
  const searchQ = (filter.search || '').trim().toLowerCase();

  const filtered = all.filter((a) => {
    if (filter.status && filter.status !== 'all' && a.status !== filter.status) {
      return false;
    }
    if (filter.city && filter.city !== 'all') {
      if ((a.city || '').trim().toLowerCase() !== filter.city.trim().toLowerCase()) {
        return false;
      }
    }
    if (filter.managerState === 'assigned' && !a.managerId) return false;
    if (filter.managerState === 'unassigned' && Boolean(a.managerId)) return false;

    if (filter.syncStatus && filter.syncStatus !== 'all') {
      if (filter.syncStatus === 'pending') {
        if (
          a.syncStatus !== 'pending' &&
          a.syncStatus !== 'local' &&
          a.syncStatus !== 'error'
        ) {
          return false;
        }
      } else if (a.syncStatus !== filter.syncStatus) {
        return false;
      }
    }

    if (!searchQ) return true;
    return (
      a.name.toLowerCase().includes(searchQ) ||
      a.code.toLowerCase().includes(searchQ) ||
      a.id.toLowerCase().includes(searchQ) ||
      (a.city || '').toLowerCase().includes(searchQ) ||
      (a.country || '').toLowerCase().includes(searchQ) ||
      (a.address || '').toLowerCase().includes(searchQ) ||
      (a.phone || '').toLowerCase().includes(searchQ) ||
      (a.email || '').toLowerCase().includes(searchQ) ||
      (a.managerName || '').toLowerCase().includes(searchQ)
    );
  });

  return {
    agencies: filtered,
    allCount: all.length,
    stats,
  };
}

async function isAgencyPendingDelete(agencyId: string): Promise<boolean> {
  try {
    const count = await db.syncQueue
      .where('status')
      .anyOf('pending', 'processing')
      .filter(
        (item) =>
          item.entity === 'agency' &&
          item.entityId === agencyId &&
          item.operation === 'delete'
      )
      .count();
    return count > 0;
  } catch {
    return false;
  }
}

export async function fetchAgencyById(
  agencyId: string
): Promise<LocalAgencyRecord | null> {
  await migrateLegacyAgenciesCacheToDexie();
  const normalizedId = agencyId.trim();
  if (!normalizedId) return null;

  if (isFirebaseConfigured) {
    try {
      const snap = await getDoc(doc(firestoreDb, AGENCIES_COLLECTION, normalizedId));
      if (snap.exists()) {
        const record = toLocalAgencyRecord(
          snap.id,
          snap.data() as Record<string, unknown>,
          'synced'
        );
        const existing = await db.agencies.get(snap.id);
        if (
          !existing ||
          existing.syncStatus !== 'pending' ||
          record.updatedAt >= existing.updatedAt
        ) {
          await db.agencies.put(record);
          await mirrorDexieAgenciesToLocalStorage();
          return record;
        }
        return existing;
      }
    } catch (error) {
      if (isFirestorePermissionDenied(error)) {
        console.warn(
          '[AgencyDatabase] Lecture agence refusée :',
          JSON.stringify(
            buildFirestoreErrorInfo(
              error,
              OperationType.GET,
              `${AGENCIES_COLLECTION}/${normalizedId}`
            )
          )
        );
      }
    }
  }

  return (await getLocalAgencyById(normalizedId)) || null;
}

export async function syncAgenciesFromFirestore(options?: {
  throwOnPermissionDenied?: boolean;
}): Promise<{
  agencies: LocalAgencyRecord[];
  source: 'firestore' | 'dexie_cache';
  syncedAt: number | null;
}> {
  await migrateLegacyAgenciesCacheToDexie();

  if (!isFirebaseConfigured) {
    const local = await getAllLocalAgencies();
    return { agencies: local, source: 'dexie_cache', syncedAt: null };
  }

  try {
    const q = query(collection(firestoreDb, AGENCIES_COLLECTION), orderBy('name'));
    const snapshot = await getDocs(q);
    const now = Date.now();

    for (const docSnap of snapshot.docs) {
      if (await isAgencyPendingDelete(docSnap.id)) continue;
      const data = docSnap.data() as Record<string, unknown>;
      const existing = await db.agencies.get(docSnap.id);
      const remoteUpdated = normalizeTimestampMs(data.updatedAt);

      if (
        existing &&
        existing.syncStatus === 'pending' &&
        existing.updatedAt > remoteUpdated
      ) {
        continue;
      }

      const record = toLocalAgencyRecord(docSnap.id, data, 'synced');
      record.lastSyncedAt = now;
      await db.agencies.put(record);
    }

    await mirrorDexieAgenciesToLocalStorage();
    const merged = await getAllLocalAgencies();
    return { agencies: merged, source: 'firestore', syncedAt: now };
  } catch (error) {
    if (isFirestorePermissionDenied(error)) {
      if (options?.throwOnPermissionDenied) {
        handleFirestoreError(error, OperationType.LIST, AGENCIES_COLLECTION);
      }
      console.warn(
        '[AgencyDatabase] Permission Firestore refusée :',
        JSON.stringify(
          buildFirestoreErrorInfo(error, OperationType.LIST, AGENCIES_COLLECTION)
        )
      );
    } else {
      console.warn('[AgencyDatabase] Bascule sur la base locale Dexie :', error);
    }
    const local = await getAllLocalAgencies();
    return { agencies: local, source: 'dexie_cache', syncedAt: null };
  }
}

export function subscribeToAgenciesDatabase(
  onUpdate: (agencies: LocalAgencyRecord[]) => void,
  onError?: (errorInfo: ReturnType<typeof buildFirestoreErrorInfo>) => void
): Unsubscribe {
  if (!isFirebaseConfigured || !auth?.currentUser) {
    void getAllLocalAgencies().then(onUpdate);
    return () => {};
  }

  const agenciesRef = query(
    collection(firestoreDb, AGENCIES_COLLECTION),
    orderBy('name')
  );
  return onSnapshot(
    agenciesRef,
    async (snapshot) => {
      const now = Date.now();
      for (const docSnap of snapshot.docs) {
        if (await isAgencyPendingDelete(docSnap.id)) continue;
        const data = docSnap.data() as Record<string, unknown>;
        const existing = await db.agencies.get(docSnap.id);
        const remoteUpdated = normalizeTimestampMs(data.updatedAt);
        if (
          existing &&
          existing.syncStatus === 'pending' &&
          existing.updatedAt > remoteUpdated
        ) {
          continue;
        }
        const record = toLocalAgencyRecord(docSnap.id, data, 'synced');
        record.lastSyncedAt = now;
        await db.agencies.put(record);
      }
      await mirrorDexieAgenciesToLocalStorage();
      const all = await getAllLocalAgencies();
      onUpdate(all);
    },
    (error) => {
      const info = buildFirestoreErrorInfo(
        error,
        OperationType.LIST,
        AGENCIES_COLLECTION
      );
      console.error('Firestore Error: ', JSON.stringify(info));
      onError?.(info);
    }
  );
}

export function sanitizeAgencyWritePayload(
  updates: Partial<LocalAgencyRecord> | (Partial<LocalAgencyRecord> & Record<string, unknown>)
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};

  if (updates.name !== undefined) {
    const clean = clampString(updates.name, 140);
    if (!clean || clean.length < 2) {
      throw new Error("Le nom de l'agence doit contenir au moins 2 caractères.");
    }
    payload.name = clean;
  }
  if (updates.code !== undefined) {
    payload.code =
      typeof updates.code === 'string' && updates.code.trim()
        ? updates.code.trim().toUpperCase().slice(0, 32)
        : '';
  }
  if (updates.city !== undefined) {
    payload.city =
      typeof updates.city === 'string' ? updates.city.trim().slice(0, 100) : '';
  }
  if (updates.country !== undefined) {
    payload.country =
      typeof updates.country === 'string' && updates.country.trim()
        ? updates.country.trim().slice(0, 80)
        : 'RDC';
  }
  if (updates.address !== undefined) {
    payload.address =
      typeof updates.address === 'string'
        ? updates.address.trim().slice(0, 240)
        : '';
  }
  if (updates.phone !== undefined) {
    payload.phone =
      typeof updates.phone === 'string' ? updates.phone.trim().slice(0, 40) : '';
  }
  if (updates.email !== undefined) {
    payload.email =
      typeof updates.email === 'string' && updates.email.trim()
        ? updates.email.trim().toLowerCase().slice(0, 180)
        : '';
  }
  if (updates.observations !== undefined) {
    payload.observations =
      typeof updates.observations === 'string'
        ? updates.observations.trim().slice(0, 1000)
        : '';
  }
  if (updates.managerId !== undefined) {
    payload.managerId = clampString(updates.managerId, 128) ?? null;
  }
  if (updates.managerName !== undefined) {
    payload.managerName = clampString(updates.managerName, 140) ?? null;
  }
  if (updates.vaultCapUSD !== undefined) {
    const val = updates.vaultCapUSD === null ? null : Number(updates.vaultCapUSD);
    payload.vaultCapUSD = val !== null && Number.isFinite(val) && val >= 0 ? val : null;
  }
  if (updates.vaultCapCDF !== undefined) {
    const val = updates.vaultCapCDF === null ? null : Number(updates.vaultCapCDF);
    payload.vaultCapCDF = val !== null && Number.isFinite(val) && val >= 0 ? val : null;
  }
  if (updates.operatingHours !== undefined) {
    payload.operatingHours = clampString(updates.operatingHours, 100) || '07h30 - 17h30';
  }
  if (updates.securityTier !== undefined) {
    payload.securityTier =
      updates.securityTier === 'high_volume' || updates.securityTier === 'hub'
        ? updates.securityTier
        : 'standard';
  }
  if (updates.status !== undefined) {
    const rawStatus =
      typeof updates.status === 'string'
        ? updates.status.trim().toLowerCase()
        : 'active';
    payload.status = VALID_STATUSES.includes(rawStatus as AgencyStatus)
      ? rawStatus
      : 'active';
  }

  return payload;
}

export async function createAgencyRecord(
  input: CreateAgencyRecordInput
): Promise<LocalAgencyRecord> {
  await migrateLegacyAgenciesCacheToDexie();

  const cleanName = clampString(input.name, 140);
  if (!cleanName || cleanName.length < 2) {
    throw new Error("Le nom de l'agence est obligatoire (minimum 2 caractères).");
  }

  const cleanCode = normalizeAgencyCode(input.code, cleanName);
  const agencyId = buildAgencyId(cleanCode, input.id);
  const now = Date.now();

  const firestorePayload: Record<string, unknown> = {
    id: agencyId,
    name: cleanName,
    code: cleanCode,
    city: clampString(input.city, 100) || '',
    country: clampString(input.country, 80) || 'RDC',
    address: clampString(input.address, 240) || '',
    phone: clampString(input.phone, 40) || '',
    email:
      typeof input.email === 'string' && input.email.trim()
        ? input.email.trim().toLowerCase().slice(0, 180)
        : '',
    observations: clampString(input.observations, 1000) || '',
    managerId: clampString(input.managerId, 128) ?? null,
    managerName: clampString(input.managerName, 140) ?? null,
    vaultCapUSD:
      typeof input.vaultCapUSD === 'number' && Number.isFinite(input.vaultCapUSD) && input.vaultCapUSD >= 0
        ? input.vaultCapUSD
        : null,
    vaultCapCDF:
      typeof input.vaultCapCDF === 'number' && Number.isFinite(input.vaultCapCDF) && input.vaultCapCDF >= 0
        ? input.vaultCapCDF
        : null,
    operatingHours: clampString(input.operatingHours, 100) || '07h30 - 17h30',
    securityTier:
      input.securityTier === 'high_volume' || input.securityTier === 'hub'
        ? input.securityTier
        : 'standard',
    status: VALID_STATUSES.includes(input.status as AgencyStatus)
      ? input.status
      : 'active',
  };

  let syncState: LocalAgencyRecord['syncStatus'] = 'synced';
  let syncedRemote = false;

  if (isFirebaseConfigured) {
    try {
      await setDoc(
        doc(firestoreDb, AGENCIES_COLLECTION, agencyId),
        {
          ...firestorePayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      syncedRemote = true;
    } catch (error) {
      if (isFirestorePermissionDenied(error)) {
        handleFirestoreError(
          error,
          OperationType.CREATE,
          `${AGENCIES_COLLECTION}/${agencyId}`
        );
      }
      syncState = 'pending';
      await db.syncQueue.add({
        entity: 'agency',
        entityId: agencyId,
        operation: 'create',
        attempts: 0,
        lastError: error instanceof Error ? error.message : 'Mode hors-ligne',
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });
    }
  } else {
    syncState = 'pending';
    await db.syncQueue.add({
      entity: 'agency',
      entityId: agencyId,
      operation: 'create',
      attempts: 0,
      lastError: 'En attente de synchronisation serveur',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    });
  }

  const record = toLocalAgencyRecord(
    agencyId,
    {
      ...firestorePayload,
      createdAt: now,
      updatedAt: now,
      ...(syncedRemote ? { lastSyncedAt: now } : {}),
    },
    syncState
  );

  await db.agencies.put(record);
  await mirrorDexieAgenciesToLocalStorage();

  if (input.actor) {
    await recordAuditLog({
      action: `Création de l'agence ${cleanName} (${cleanCode})`,
      category: 'operations',
      severity: 'info',
      details: `Agence ${cleanName} (${record.city || record.country}) enregistrée avec le statut ${record.status}.`,
      actorName: input.actor.name,
      actorRole: input.actor.role,
      actorUid: input.actor.uid,
      agencyId: record.id,
      agencyName: record.name,
    });
  }

  return record;
}

export async function updateAgencyRecord(
  agencyId: string,
  updates: Partial<LocalAgencyRecord> & Record<string, unknown>,
  actor?: AgencyActor
): Promise<LocalAgencyRecord | null> {
  await migrateLegacyAgenciesCacheToDexie();
  const cleanId = agencyId.trim();
  if (!cleanId) return null;

  const existing = await db.agencies.get(cleanId);
  const sanitized = sanitizeAgencyWritePayload(updates);
  const now = Date.now();

  let syncState: LocalAgencyRecord['syncStatus'] = 'synced';
  let syncedRemote = false;

  if (isFirebaseConfigured) {
    try {
      await updateDoc(doc(firestoreDb, AGENCIES_COLLECTION, cleanId), {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
      syncedRemote = true;
    } catch (error) {
      if (isFirestorePermissionDenied(error)) {
        handleFirestoreError(
          error,
          OperationType.UPDATE,
          `${AGENCIES_COLLECTION}/${cleanId}`
        );
      }
      syncState = 'pending';
      await db.syncQueue.add({
        entity: 'agency',
        entityId: cleanId,
        operation: 'update',
        attempts: 0,
        lastError: error instanceof Error ? error.message : 'Mode hors-ligne',
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });
    }
  } else {
    syncState = 'pending';
    await db.syncQueue.add({
      entity: 'agency',
      entityId: cleanId,
      operation: 'update',
      attempts: 0,
      lastError: 'En attente de synchronisation serveur',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    });
  }

  const nextRecord = toLocalAgencyRecord(
    cleanId,
    {
      ...(existing || {}),
      ...sanitized,
      id: cleanId,
      updatedAt: now,
      ...(syncedRemote ? { lastSyncedAt: now } : {}),
    } as Record<string, unknown>,
    syncState
  );

  await db.agencies.put(nextRecord);
  await mirrorDexieAgenciesToLocalStorage();

  if (actor) {
    await recordAuditLog({
      action: `Mise à jour de l'agence ${nextRecord.name} (${cleanId})`,
      category: 'operations',
      severity: 'info',
      details: `Modifications appliquées sur l'agence ${nextRecord.name} (statut : ${nextRecord.status}).`,
      actorName: actor.name,
      actorRole: actor.role,
      actorUid: actor.uid,
      agencyId: cleanId,
      agencyName: nextRecord.name,
    });
  }

  return nextRecord;
}

export async function deleteAgencyRecord(
  agencyId: string,
  actor?: AgencyActor
): Promise<void> {
  await migrateLegacyAgenciesCacheToDexie();
  const cleanId = agencyId.trim();
  if (!cleanId) return;

  const existing = await db.agencies.get(cleanId);
  const now = Date.now();

  if (isFirebaseConfigured) {
    try {
      await deleteDoc(doc(firestoreDb, AGENCIES_COLLECTION, cleanId));
    } catch (error) {
      if (isFirestorePermissionDenied(error)) {
        handleFirestoreError(
          error,
          OperationType.DELETE,
          `${AGENCIES_COLLECTION}/${cleanId}`
        );
      }
      await db.syncQueue.add({
        entity: 'agency',
        entityId: cleanId,
        operation: 'delete',
        attempts: 0,
        lastError: error instanceof Error ? error.message : 'Mode hors-ligne',
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });
    }
  } else {
    await db.syncQueue.add({
      entity: 'agency',
      entityId: cleanId,
      operation: 'delete',
      attempts: 0,
      lastError: 'En attente de suppression serveur',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    });
  }

  await db.agencies.delete(cleanId);
  await mirrorDexieAgenciesToLocalStorage();

  if (actor) {
    await recordAuditLog({
      action: `Suppression de l'agence ${existing?.name || cleanId}`,
      category: 'operations',
      severity: 'warning',
      details: `L'agence ${existing?.name || cleanId} (${cleanId}) a été supprimée du réseau.`,
      actorName: actor.name,
      actorRole: actor.role,
      actorUid: actor.uid,
      agencyId: cleanId,
      agencyName: existing?.name,
    });
  }
}

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildAgenciesCsvContent(
  agencies: LocalAgencyRecord[],
  personnelCounts: Record<string, number> = {}
): string {
  const headers = [
    'ID',
    'Code',
    'Nom',
    'Ville',
    'Pays',
    'Adresse',
    'Telephone',
    'Email',
    'ResponsableID',
    'ResponsableNom',
    'Effectif',
    'Statut',
    'SynchroBDD',
    'MisAJourLe',
  ];

  const rows = agencies.map((a) => [
    a.id,
    a.code,
    a.name,
    a.city || '',
    a.country || '',
    a.address || '',
    a.phone || '',
    a.email || '',
    a.managerId || '',
    a.managerName || '',
    personnelCounts[a.id] ?? 0,
    a.status,
    a.syncStatus,
    a.updatedAt ? new Date(a.updatedAt).toISOString() : '',
  ]);

  return [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(';'))
    .join('\n');
}

export function buildAgenciesJsonContent(
  agencies: LocalAgencyRecord[],
  personnelCounts: Record<string, number> = {}
): string {
  const payload = agencies.map((a) => ({
    id: a.id,
    code: a.code,
    name: a.name,
    city: a.city || null,
    country: a.country || 'RDC',
    address: a.address || null,
    phone: a.phone || null,
    email: a.email || null,
    observations: a.observations || null,
    managerId: a.managerId || null,
    managerName: a.managerName || null,
    personnelCount: personnelCounts[a.id] ?? 0,
    status: a.status,
    syncStatus: a.syncStatus,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  }));
  return JSON.stringify(payload, null, 2);
}
