import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db as dexieDb, type LocalAuditLogRecord } from '../lib/db';
import { auth, db as firestoreDb, isFirebaseConfigured } from '../lib/firebase';

export type AuditSeverity = 'info' | 'warning' | 'critical' | 'security';
export type AuditCategory =
  | 'all'
  | 'auth'
  | 'security'
  | 'operations'
  | 'sync'
  | 'config'
  | 'rbac'
  | 'billetage'
  | 'reports'
  | 'finance';

export interface AuditLogEntry {
  id: string;
  action: string;
  category:
    | 'auth'
    | 'security'
    | 'operations'
    | 'sync'
    | 'config'
    | 'rbac'
    | 'billetage'
    | 'reports'
    | 'finance';
  severity: AuditSeverity;
  details: string;
  actorName: string;
  actorRole: string;
  actorUid?: string;
  agencyId?: string;
  agencyName?: string;
  timestamp: number;
  previousHash?: string;
  integrityHash?: string;
  metadata?: Record<string, unknown>;
}

export interface AuditHashChainVerification {
  valid: boolean;
  totalChecked: number;
  chainedCount: number;
  brokenIds: string[];
}

const LOCAL_AUDIT_STORAGE_KEY = 'ets_amani_local_audit_logs';

/**
 * Fallback SHA-256 déterministe pur TypeScript (UTF-8) si WebCrypto n'est pas disponible.
 */
function sha256FallbackHex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + k[i] + w[i]) >>> 0;
      const s0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  return h.map((v) => v.toString(16).padStart(8, '0')).join('');
}

/**
 * Calcule une empreinte SHA-256 hexadécimale sur navigateur (WebCrypto) ou Node.
 */
export async function computeSha256Hex(input: string): Promise<string> {
  try {
    if (typeof globalThis.crypto?.subtle?.digest === 'function') {
      const encoded = new TextEncoder().encode(input);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback déterministe ci-dessous
  }
  return sha256FallbackHex(input);
}

export function buildAuditCanonicalPayload(params: {
  previousHash: string;
  timestamp: number;
  action: string;
  category: string;
  severity: string;
  actorUid?: string;
  actorRole: string;
  agencyId?: string;
  details: string;
}): string {
  return [
    params.previousHash || 'GENESIS',
    String(params.timestamp),
    params.action,
    params.category,
    params.severity,
    params.actorUid || '',
    params.actorRole,
    params.agencyId || '',
    params.details,
  ].join('|');
}

/**
 * Récupère le journal d'audit local en mode Offline-First.
 * Aucune donnée fictive ou de démonstration n'est injectée.
 */
export function getLocalAuditLogs(): AuditLogEntry[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LOCAL_AUDIT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return [];
}

/**
 * Enregistre un événement d'audit chaîné (SHA-256) de manière persistante :
 * Dexie `auditLogs` + localStorage + SyncQueue + écriture Firestore idempotente par ID.
 */
export async function recordAuditLog(
  entry: Omit<AuditLogEntry, 'id' | 'timestamp' | 'previousHash' | 'integrityHash'>
): Promise<AuditLogEntry> {
  const effectiveActorUid =
    entry.actorUid ||
    (auth?.currentUser?.uid ? auth.currentUser.uid : undefined);

  const timestamp = Date.now();
  const id = `audit-${timestamp}-${Math.random().toString(36).substring(2, 7)}`;

  let previousHash = 'GENESIS';
  try {
    const latestDexie = await dexieDb.auditLogs.orderBy('timestamp').reverse().first();
    if (latestDexie?.integrityHash) {
      previousHash = latestDexie.integrityHash;
    } else {
      const localLatest = getLocalAuditLogs().find((l) => Boolean(l.integrityHash));
      if (localLatest?.integrityHash) {
        previousHash = localLatest.integrityHash;
      }
    }
  } catch {
    const localLatest = getLocalAuditLogs().find((l) => Boolean(l.integrityHash));
    if (localLatest?.integrityHash) {
      previousHash = localLatest.integrityHash;
    }
  }

  const canonicalPayload = buildAuditCanonicalPayload({
    previousHash,
    timestamp,
    action: entry.action,
    category: entry.category,
    severity: entry.severity,
    actorUid: effectiveActorUid,
    actorRole: entry.actorRole,
    agencyId: entry.agencyId,
    details: entry.details,
  });
  const integrityHash = await computeSha256Hex(canonicalPayload);

  const newEntry: AuditLogEntry = {
    ...entry,
    ...(effectiveActorUid ? { actorUid: effectiveActorUid } : {}),
    id,
    timestamp,
    previousHash,
    integrityHash,
  };

  // 1. Enregistrement garanti dans Dexie + file de synchro
  const dexieRecord: LocalAuditLogRecord = {
    ...newEntry,
    syncStatus: 'pending',
  };
  try {
    await dexieDb.auditLogs.put(dexieRecord);
  } catch (err) {
    console.warn('Erreur écriture Dexie auditLogs:', err);
  }

  // 2. Miroir localStorage (accès rapide hors-ligne)
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = getLocalAuditLogs();
      const updated = [newEntry, ...existing].slice(0, 500);
      localStorage.setItem(LOCAL_AUDIT_STORAGE_KEY, JSON.stringify(updated));
    }
  } catch (error) {
    console.error('Erreur enregistrement audit log local:', error);
  }

  // 3. Tentative d'enregistrement direct dans Firestore si connecté, sinon SyncQueue
  let syncedRemote = false;
  if (
    isFirebaseConfigured &&
    auth?.currentUser &&
    (typeof navigator === 'undefined' || navigator.onLine)
  ) {
    try {
      const cleanEntry = Object.fromEntries(
        Object.entries({
          ...newEntry,
        }).filter(([, value]) => value !== undefined)
      );
      await setDoc(
        doc(firestoreDb, 'auditLogs', newEntry.id),
        {
          ...cleanEntry,
          createdAtClient: newEntry.timestamp,
          timestamp: serverTimestamp(),
          syncStatus: 'synced',
        },
        { merge: true }
      );
      syncedRemote = true;
      await dexieDb.auditLogs.update(newEntry.id, { syncStatus: 'synced' }).catch(() => {});
    } catch {
      syncedRemote = false;
    }
  }

  if (!syncedRemote && isFirebaseConfigured && auth?.currentUser?.uid) {
    try {
      const now = Date.now();
      await dexieDb.syncQueue.add({
        entity: 'auditLog',
        entityId: newEntry.id,
        operation: 'create',
        attempts: 0,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });
    } catch {
      // ignore if queue unavailable
    }
  }

  return newEntry;
}

/**
 * Vérifie l'intégrité cryptographique et le chaînage SHA-256 des journaux d'audit.
 */
export async function verifyAuditHashChain(
  logs: AuditLogEntry[]
): Promise<AuditHashChainVerification> {
  const sortedAsc = [...logs].sort((a, b) => a.timestamp - b.timestamp);
  const brokenIds: string[] = [];
  const seenHashes = new Set<string>();
  let chainedCount = 0;

  for (const log of sortedAsc) {
    if (!log.integrityHash) {
      continue;
    }
    chainedCount++;
    const payload = buildAuditCanonicalPayload({
      previousHash: log.previousHash || 'GENESIS',
      timestamp: log.timestamp,
      action: log.action,
      category: log.category,
      severity: log.severity,
      actorUid: log.actorUid,
      actorRole: log.actorRole,
      agencyId: log.agencyId,
      details: log.details,
    });
    const recomputed = await computeSha256Hex(payload);
    if (recomputed !== log.integrityHash) {
      brokenIds.push(log.id);
      continue;
    }

    if (log.previousHash && log.previousHash !== 'GENESIS' && !seenHashes.has(log.previousHash)) {
      // Si l'entrée précédente de la chaîne a été supprimée ou altérée, signaler la rupture
      if (seenHashes.size > 0) {
        brokenIds.push(log.id);
      }
    }

    seenHashes.add(log.integrityHash);
  }

  return {
    valid: brokenIds.length === 0,
    totalChecked: sortedAsc.length,
    chainedCount,
    brokenIds,
  };
}

/**
 * Charge les logs combinés (Firestore si dispo + Dexie + localStorage).
 */
export async function getCombinedAuditLogs(): Promise<AuditLogEntry[]> {
  let dexieLogs: AuditLogEntry[] = [];
  try {
    dexieLogs = await dexieDb.auditLogs.toArray();
  } catch {
    dexieLogs = [];
  }
  const localLogs = getLocalAuditLogs();
  let remoteLogs: AuditLogEntry[] = [];

  if (isFirebaseConfigured) {
    try {
      const auditRef = collection(firestoreDb, 'auditLogs');
      const q = query(auditRef, orderBy('timestamp', 'desc'), limit(200));
      const snapshot = await getDocs(q);

      if (!snapshot.empty) {
        remoteLogs = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          let timestamp = Date.now();
          if (typeof data.createdAtClient === 'number') {
            timestamp = data.createdAtClient;
          } else if (data.timestamp?.seconds) {
            timestamp = data.timestamp.seconds * 1000;
          } else if (typeof data.timestamp === 'number') {
            timestamp = data.timestamp;
          }
          return {
            id: docSnap.id,
            action: data.action || 'Action administrative',
            category: data.category || 'security',
            severity: data.severity || 'info',
            details: data.details || '',
            actorName: data.actorName || 'Utilisateur',
            actorRole: data.actorRole || 'administrateur_systeme',
            actorUid: data.actorUid,
            agencyId: data.agencyId,
            agencyName: data.agencyName,
            timestamp,
            previousHash: typeof data.previousHash === 'string' ? data.previousHash : undefined,
            integrityHash: typeof data.integrityHash === 'string' ? data.integrityHash : undefined,
            metadata: data.metadata,
          };
        });
      }
    } catch {
      // Si hors ligne ou permissions insuffisantes, fallback local
    }
  }

  const seenIds = new Set<string>();
  const combined: AuditLogEntry[] = [];
  for (const log of [...dexieLogs, ...localLogs, ...remoteLogs]) {
    if (!seenIds.has(log.id)) {
      seenIds.add(log.id);
      combined.push(log);
    }
  }

  return combined.sort((a, b) => b.timestamp - a.timestamp);
}
