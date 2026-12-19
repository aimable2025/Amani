import { db, type LocalInterAgencyTransfer, type SyncQueueItem } from '../lib/db';

export const TRANSFER_QUEUE_BASE_BACKOFF_MS = 2_000;
export const TRANSFER_QUEUE_MAX_BACKOFF_MS = 60_000;
export const TRANSFER_MAX_RETRY_ATTEMPTS = 8;

export type QueueConnectionState = 'online' | 'unstable' | 'offline';

export interface QueuedTransferEntry {
  queueItemId: number;
  transferId: string;
  reference: string;
  operation: SyncQueueItem['operation'];
  status: SyncQueueItem['status'];
  attempts: number;
  maxAttempts: number;
  errorKind: 'network' | 'permanent' | null;
  lastError: string | null;
  lastAttemptAt: number | null;
  nextRetryAt: number | null;
  createdAt: number;
  updatedAt: number;
  canCancel: boolean;
  canRetry: boolean;
  amount: number | null;
  currency: 'USD' | 'CDF' | null;
  sourceAgencyName: string | null;
  targetAgencyName: string | null;
  transferStatus: LocalInterAgencyTransfer['status'] | null;
}

export interface TransferQueueSnapshot {
  connectionState: QueueConnectionState;
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  processingCount: number;
  failedCount: number;
  totalUnsynced: number;
  nextRetryAt: number | null;
  lastSyncAt: number | null;
  lastSyncError: string | null;
  items: QueuedTransferEntry[];
}

export type TransferQueueEvent = {
  isSyncing?: boolean;
  lastSyncAt?: number | null;
  lastSyncError?: string | null;
  isOnline?: boolean;
};

type QueueListener = (event: TransferQueueEvent) => void;

const listeners = new Set<QueueListener>();

let runtimeIsSyncing = false;
let runtimeLastSyncAt: number | null = null;
let runtimeLastSyncError: string | null = null;

function detectBrowserOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine;
}

/**
 * Classifie une erreur de synchronisation afin de distinguer une coupure réseau /
 * instabilité transitoire d'une erreur métier ou de permissions définitive.
 */
export function isTransientNetworkError(error: unknown): boolean {
  if (!error) return !detectBrowserOnline();

  const maybeObj = error as { code?: unknown; message?: unknown; name?: unknown };
  const code = typeof maybeObj.code === 'string' ? maybeObj.code.toLowerCase() : '';
  const name = typeof maybeObj.name === 'string' ? maybeObj.name.toLowerCase() : '';
  const message =
    error instanceof Error
      ? error.message.toLowerCase()
      : typeof maybeObj.message === 'string'
        ? maybeObj.message.toLowerCase()
        : String(error).toLowerCase();

  // Codes Firebase/Firestore explicitement permanents
  if (
    code.includes('permission-denied') ||
    code.includes('invalid-argument') ||
    code.includes('unauthenticated') ||
    code.includes('failed-precondition') ||
    code.includes('not-found')
  ) {
    return false;
  }

  if (!detectBrowserOnline()) return true;

  if (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('resource-exhausted') ||
    code.includes('aborted') ||
    code.includes('internal') ||
    code.includes('cancelled')
  ) {
    return true;
  }

  if (name === 'typeerror' && message.includes('fetch')) {
    return true;
  }

  const transientTokens = [
    'network',
    'offline',
    'hors ligne',
    'hors-ligne',
    'timeout',
    'timed out',
    'deadline',
    'unavailable',
    'indisponible',
    'connection',
    'connexion',
    'failed to fetch',
    'load failed',
    'econnreset',
    'etimedout',
    'enotfound',
    'socket',
    'err_internet_disconnected',
    'err_network',
  ];

  return transientTokens.some((token) => message.includes(token));
}

/**
 * Calcule un délai de nouvelle tentative en backoff exponentiel plafonné à 60 s.
 * Le jitter évite les pics de requêtes simultanés au retour de la connexion.
 */
export function computeBackoffDelayMs(
  attempts: number,
  options?: { baseMs?: number; maxMs?: number; jitterRatio?: number }
): number {
  const baseMs = options?.baseMs ?? TRANSFER_QUEUE_BASE_BACKOFF_MS;
  const maxMs = options?.maxMs ?? TRANSFER_QUEUE_MAX_BACKOFF_MS;
  const jitterRatio = options?.jitterRatio ?? 0;

  const safeAttempts = Math.max(1, Math.floor(attempts));
  const raw = Math.min(maxMs, baseMs * Math.pow(2, safeAttempts - 1));
  if (jitterRatio <= 0) return raw;

  const jitter = (Math.random() * 2 - 1) * jitterRatio * raw;
  return Math.max(500, Math.round(Math.min(maxMs, raw + jitter)));
}

/**
 * Notifie tous les abonnés UI qu'un événement de file d'attente / synchro est survenu.
 */
export function notifyTransferQueueChanged(event: TransferQueueEvent = {}): void {
  if (typeof event.isSyncing === 'boolean') {
    runtimeIsSyncing = event.isSyncing;
  }
  if (event.lastSyncAt !== undefined) {
    runtimeLastSyncAt = event.lastSyncAt;
  }
  if (event.lastSyncError !== undefined) {
    runtimeLastSyncError = event.lastSyncError;
  }

  const payload: TransferQueueEvent = {
    isSyncing: runtimeIsSyncing,
    lastSyncAt: runtimeLastSyncAt,
    lastSyncError: runtimeLastSyncError,
    isOnline: event.isOnline ?? detectBrowserOnline(),
  };

  for (const listener of listeners) {
    try {
      listener(payload);
    } catch {
      // Ne jamais casser la file à cause d'un listener UI
    }
  }
}

/**
 * Abonne un composant React ou un contrôleur aux changements d'état de la file de transferts.
 */
export function subscribeTransferQueue(listener: QueueListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Enfile ou met à jour de façon idempotente une opération de synchronisation
 * pour un transfert inter-agences dans la table Dexie `syncQueue`.
 * À appeler de préférence à l'intérieur d'une transaction Dexie `rw`.
 */
export async function enqueueTransferSync(
  transferId: string,
  operation: SyncQueueItem['operation'],
  options?: { idempotencyKey?: string | null; now?: number }
): Promise<SyncQueueItem> {
  const now = options?.now ?? Date.now();
  const candidates = await db.syncQueue
    .where('entity')
    .equals('interAgencyTransfer')
    .filter((item) => item.entityId === transferId && item.status !== 'completed')
    .toArray();

  // Tri du plus récent au plus ancien
  candidates.sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
  const existing = candidates[0];

  if (existing && existing.id !== undefined) {
    // Si le transfert a été créé hors-ligne et jamais encore envoyé,
    // une mise à jour locale ultérieure conserve l'opération 'create'.
    const mergedOperation: SyncQueueItem['operation'] =
      operation === 'delete'
        ? 'delete'
        : existing.operation === 'create'
          ? 'create'
          : operation;

    const patch: Partial<SyncQueueItem> = {
      operation: mergedOperation,
      status: 'pending',
      attempts: 0,
      lastError: null,
      errorKind: null,
      nextRetryAt: null,
      updatedAt: now,
      ...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    };

    await db.syncQueue.update(existing.id, patch);

    // Marquer les doublons éventuels comme consolidés pour garder une file propre
    for (const dup of candidates.slice(1)) {
      if (dup.id !== undefined) {
        await db.syncQueue.update(dup.id, {
          status: 'completed',
          lastError: 'Consolidé dans une opération de transfert plus récente',
          updatedAt: now,
        });
      }
    }

    return { ...existing, ...patch };
  }

  const newItem: SyncQueueItem = {
    entity: 'interAgencyTransfer',
    entityId: transferId,
    operation,
    attempts: 0,
    lastError: null,
    errorKind: null,
    lastAttemptAt: null,
    nextRetryAt: null,
    idempotencyKey: options?.idempotencyKey ?? null,
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };

  const insertedId = await db.syncQueue.add(newItem);
  return { ...newItem, id: Number(insertedId) };
}

/**
 * Construit un instantané lisible de la file d'attente des transferts pour l'interface.
 */
export async function getTransferQueueSnapshot(
  options?: { agencyId?: string | null; isGlobal?: boolean }
): Promise<TransferQueueSnapshot> {
  const isOnline = detectBrowserOnline();
  const [rawQueue, allTransfers] = await Promise.all([
    db.syncQueue
      .where('entity')
      .equals('interAgencyTransfer')
      .filter((item) => item.status !== 'completed')
      .toArray(),
    db.interAgencyTransfers.toArray(),
  ]);

  const transferMap = new Map<string, LocalInterAgencyTransfer>();
  for (const trf of allTransfers) {
    transferMap.set(trf.id, trf);
  }

  // Conserver l'entrée la plus récente par transfert
  const deduped = new Map<string, SyncQueueItem>();
  for (const item of rawQueue) {
    const prev = deduped.get(item.entityId);
    if (!prev || (item.id ?? 0) >= (prev.id ?? 0)) {
      deduped.set(item.entityId, item);
    }
  }

  const items: QueuedTransferEntry[] = [];
  let pendingCount = 0;
  let processingCount = 0;
  let failedCount = 0;
  let nextRetryAt: number | null = null;

  for (const item of deduped.values()) {
    const trf = transferMap.get(item.entityId);

    // Filtrer par agence pour les utilisateurs non-globaux lorsque le transfert local est connu
    if (
      trf &&
      !options?.isGlobal &&
      options?.agencyId &&
      trf.sourceAgencyId !== options.agencyId &&
      trf.targetAgencyId !== options.agencyId
    ) {
      continue;
    }

    if (item.status === 'pending') pendingCount++;
    else if (item.status === 'processing') processingCount++;
    else if (item.status === 'failed') failedCount++;

    if (
      item.status === 'pending' &&
      typeof item.nextRetryAt === 'number' &&
      item.nextRetryAt > Date.now()
    ) {
      nextRetryAt = nextRetryAt === null ? item.nextRetryAt : Math.min(nextRetryAt, item.nextRetryAt);
    }

    items.push({
      queueItemId: item.id ?? 0,
      transferId: item.entityId,
      reference: trf?.reference || item.entityId,
      operation: item.operation,
      status: item.status,
      attempts: item.attempts || 0,
      maxAttempts: TRANSFER_MAX_RETRY_ATTEMPTS,
      errorKind: item.errorKind ?? null,
      lastError: item.lastError ?? trf?.syncError ?? null,
      lastAttemptAt: item.lastAttemptAt ?? null,
      nextRetryAt: item.nextRetryAt ?? null,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      canCancel: item.operation === 'create' && item.status !== 'processing' && Boolean(trf),
      canRetry: item.status === 'failed' || (item.status === 'pending' && (item.attempts || 0) > 0),
      amount: trf ? Number(trf.amount) : null,
      currency: trf?.currency ?? null,
      sourceAgencyName: trf?.sourceAgencyName ?? null,
      targetAgencyName: trf?.targetAgencyName ?? null,
      transferStatus: trf?.status ?? null,
    });
  }

  items.sort((a, b) => {
    const rank = (s: SyncQueueItem['status']) =>
      s === 'failed' ? 0 : s === 'processing' ? 1 : 2;
    const diff = rank(a.status) - rank(b.status);
    return diff !== 0 ? diff : b.createdAt - a.createdAt;
  });

  const hasTransientRetry = items.some(
    (item) => item.status === 'pending' && item.errorKind === 'network' && item.attempts > 0
  );
  const connectionState: QueueConnectionState = !isOnline
    ? 'offline'
    : hasTransientRetry || failedCount > 0
      ? 'unstable'
      : 'online';

  return {
    connectionState,
    isOnline,
    isSyncing: runtimeIsSyncing,
    pendingCount,
    processingCount,
    failedCount,
    totalUnsynced: pendingCount + processingCount + failedCount,
    nextRetryAt,
    lastSyncAt: runtimeLastSyncAt,
    lastSyncError: runtimeLastSyncError,
    items,
  };
}

/**
 * Remet immédiatement un transfert en attente de synchronisation (sans attendre le backoff).
 */
export async function retryTransferSync(
  transferId: string,
  options?: { triggerSync?: () => Promise<unknown> }
): Promise<boolean> {
  const now = Date.now();
  const found = await db.syncQueue
    .where('entity')
    .equals('interAgencyTransfer')
    .filter((item) => item.entityId === transferId && item.status !== 'completed')
    .toArray();

  if (found.length === 0) {
    const trf = await db.interAgencyTransfers.get(transferId);
    if (!trf || trf.syncStatus === 'synced') return false;
    await db.transaction('rw', db.interAgencyTransfers, db.syncQueue, async () => {
      await enqueueTransferSync(transferId, 'update', { now });
      await db.interAgencyTransfers.update(transferId, {
        syncStatus: 'pending',
        syncError: null,
        updatedAt: now,
      });
    });
  } else {
    await db.transaction('rw', db.interAgencyTransfers, db.syncQueue, async () => {
      for (const item of found) {
        if (item.id !== undefined) {
          await db.syncQueue.update(item.id, {
            status: 'pending',
            attempts: 0,
            lastError: null,
            errorKind: null,
            nextRetryAt: null,
            updatedAt: now,
          });
        }
      }
      const trf = await db.interAgencyTransfers.get(transferId);
      if (trf) {
        await db.interAgencyTransfers.update(transferId, {
          syncStatus: 'pending',
          syncError: null,
          updatedAt: now,
        });
      }
    });
  }

  notifyTransferQueueChanged();
  if (options?.triggerSync && detectBrowserOnline()) {
    await options.triggerSync();
  }
  return true;
}

/**
 * Réinitialise tous les transferts en échec (ou en attente de backoff) pour retenter leur envoi.
 */
export async function retryAllFailedTransfers(
  options?: { triggerSync?: () => Promise<unknown> }
): Promise<number> {
  const now = Date.now();
  const candidates = await db.syncQueue
    .where('entity')
    .equals('interAgencyTransfer')
    .filter((item) => item.status === 'failed' || (item.status === 'pending' && (item.nextRetryAt ?? 0) > now))
    .toArray();

  if (candidates.length === 0) return 0;

  const affectedTransferIds = new Set<string>();
  await db.transaction('rw', db.interAgencyTransfers, db.syncQueue, async () => {
    for (const item of candidates) {
      affectedTransferIds.add(item.entityId);
      if (item.id !== undefined) {
        await db.syncQueue.update(item.id, {
          status: 'pending',
          attempts: 0,
          lastError: null,
          errorKind: null,
          nextRetryAt: null,
          updatedAt: now,
        });
      }
    }
    for (const transferId of affectedTransferIds) {
      const trf = await db.interAgencyTransfers.get(transferId);
      if (trf) {
        await db.interAgencyTransfers.update(transferId, {
          syncStatus: 'pending',
          syncError: null,
          updatedAt: now,
        });
      }
    }
  });

  notifyTransferQueueChanged();
  if (options?.triggerSync && detectBrowserOnline()) {
    await options.triggerSync();
  }
  return affectedTransferIds.size;
}

/**
 * Retire de la file un transfert créé localement et jamais encore transmis au serveur.
 * Refuse catégoriquement de supprimer une écriture déjà synchronisée ou une simple mise à jour.
 */
export async function cancelQueuedTransfer(transferId: string): Promise<boolean> {
  const items = await db.syncQueue
    .where('entity')
    .equals('interAgencyTransfer')
    .filter((item) => item.entityId === transferId && item.status !== 'completed')
    .toArray();

  const createItem = items.find((i) => i.operation === 'create' && i.status !== 'processing');
  if (!createItem) {
    throw new Error(
      'Seul un transfert créé localement et non encore transmis peut être annulé depuis la file.'
    );
  }

  const trf = await db.interAgencyTransfers.get(transferId);
  if (trf && trf.syncStatus === 'synced') {
    throw new Error('Ce transfert est déjà synchronisé sur le serveur et ne peut plus être annulé.');
  }

  await db.transaction('rw', db.interAgencyTransfers, db.syncQueue, async () => {
    for (const item of items) {
      if (item.id !== undefined) {
        await db.syncQueue.delete(item.id);
      }
    }
    await db.interAgencyTransfers.delete(transferId);
  });

  notifyTransferQueueChanged();
  return true;
}

/**
 * Formate un temps restant avant prochaine tentative (en français compact).
 */
export function formatRetryCountdown(nextRetryAt: number | null, now = Date.now()): string | null {
  if (!nextRetryAt || nextRetryAt <= now) return null;
  const seconds = Math.max(1, Math.ceil((nextRetryAt - now) / 1000));
  if (seconds < 60) return `dans ${seconds}s`;
  const minutes = Math.ceil(seconds / 60);
  return `dans ${minutes} min`;
}
