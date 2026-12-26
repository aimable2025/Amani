import { db, type SyncQueueItem } from '../lib/db';
import { TRANSFER_MAX_RETRY_ATTEMPTS, notifyTransferQueueChanged } from './TransferQueueService';

export const DEFAULT_MAX_RETRY_ATTEMPTS = 5;

export interface SyncEntityMeta {
  label: string;
  isCritical: boolean;
}

export const SYNC_ENTITY_META: Record<SyncQueueItem['entity'], SyncEntityMeta> = {
  interAgencyTransfer: { label: 'Transferts inter-agences', isCritical: true },
  financialTransaction: { label: 'Transactions financières', isCritical: true },
  financialLedger: { label: 'Journal comptable (Ledger)', isCritical: true },
  agentFundStock: { label: 'Stocks de fonds agents', isCritical: true },
  replenishmentRequest: { label: 'Commandes ravitaillement', isCritical: true },
  clientOrder: { label: 'Commandes clients', isCritical: true },
  operation: { label: 'Opérations agence', isCritical: true },
  operationAssignment: { label: 'Affectations opérations', isCritical: false },
  bordereau: { label: 'Bordereaux', isCritical: true },
  billetage: { label: 'Billetages caisse', isCritical: true },
  cashSession: { label: 'Sessions de caisse', isCritical: true },
  cashHandover: { label: 'Remises de caisse', isCritical: true },
  reconciliationRecord: { label: 'Rapprochements', isCritical: true },
  physicalInventory: { label: 'Inventaires physiques', isCritical: true },
  financialAnomaly: { label: 'Anomalies financières', isCritical: true },
  financialDelegation: { label: 'Délégations financières', isCritical: true },
  debt: { label: 'Dettes & créances', isCritical: true },
  report: { label: 'Rapports officiels', isCritical: true },
  salary: { label: 'Salaires', isCritical: true },
  salaryClaim: { label: 'Réclamations salariales', isCritical: false },
  salaryAdvance: { label: 'Avances sur salaire', isCritical: true },
  exchangeRate: { label: 'Taux de change', isCritical: true },
  exchangePolicy: { label: 'Politiques de change', isCritical: true },
  user: { label: 'Utilisateurs', isCritical: false },
  agency: { label: 'Agences', isCritical: false },
  chatMessage: { label: 'Messages chat', isCritical: false },
  broadcast: { label: 'Annonces & diffusions', isCritical: false },
  auditLog: { label: 'Journal d’audit', isCritical: false },
};

export function getSyncEntityMeta(entity: SyncQueueItem['entity']): SyncEntityMeta {
  return SYNC_ENTITY_META[entity] || { label: entity, isCritical: false };
}

export interface GlobalQueueEntry {
  queueItemId: number;
  entity: SyncQueueItem['entity'];
  entityLabel: string;
  isCritical: boolean;
  entityId: string;
  operation: SyncQueueItem['operation'];
  status: SyncQueueItem['status'];
  attempts: number;
  maxAttempts: number;
  errorKind: 'network' | 'permanent' | null;
  lastError: string | null;
  nextRetryAt: number | null;
  lastAttemptAt: number | null;
  createdAt: number;
  updatedAt: number;
  canRetry: boolean;
}

export interface EntityQueueSummary {
  entity: SyncQueueItem['entity'];
  label: string;
  isCritical: boolean;
  pendingCount: number;
  processingCount: number;
  failedCount: number;
  totalActive: number;
}

export interface GlobalSyncQueueSnapshot {
  pendingCount: number;
  processingCount: number;
  failedCount: number;
  permanentFailedCount: number;
  completedCount: number;
  smsPendingCount: number;
  smsFailedCount: number;
  totalActive: number;
  nextRetryAt: number | null;
  byEntity: EntityQueueSummary[];
  items: GlobalQueueEntry[];
}

function getMaxAttempts(entity: SyncQueueItem['entity']): number {
  return entity === 'interAgencyTransfer'
    ? TRANSFER_MAX_RETRY_ATTEMPTS
    : DEFAULT_MAX_RETRY_ATTEMPTS;
}

function detectOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine;
}

/**
 * Construit une vue consolidée et filtrable de toute la file `syncQueue`
 * (toutes entités confondues) ainsi que des compteurs `smsSyncQueue`.
 */
export async function getGlobalSyncQueueSnapshot(options?: {
  limitCompleted?: number;
  now?: number;
}): Promise<GlobalSyncQueueSnapshot> {
  const now = options?.now ?? Date.now();
  const limitCompleted = options?.limitCompleted ?? 25;

  const [allItems, smsPendingCount, smsFailedCount] = await Promise.all([
    db.syncQueue.toArray().catch(() => [] as SyncQueueItem[]),
    db.smsSyncQueue.where('status').equals('pending').count().catch(() => 0),
    db.smsSyncQueue.where('status').equals('failed').count().catch(() => 0),
  ]);

  let pendingCount = 0;
  let processingCount = 0;
  let failedCount = 0;
  let permanentFailedCount = 0;
  let completedCount = 0;
  let nextRetryAt: number | null = null;

  const entityStats = new Map<SyncQueueItem['entity'], EntityQueueSummary>();
  const activeEntries: GlobalQueueEntry[] = [];
  const completedEntries: GlobalQueueEntry[] = [];

  for (const item of allItems) {
    const meta = getSyncEntityMeta(item.entity);
    const maxAttempts = getMaxAttempts(item.entity);

    const entry: GlobalQueueEntry = {
      queueItemId: item.id ?? 0,
      entity: item.entity,
      entityLabel: meta.label,
      isCritical: meta.isCritical,
      entityId: item.entityId,
      operation: item.operation,
      status: item.status,
      attempts: item.attempts || 0,
      maxAttempts,
      errorKind: item.errorKind ?? null,
      lastError: item.lastError ?? null,
      nextRetryAt: item.nextRetryAt ?? null,
      lastAttemptAt: item.lastAttemptAt ?? null,
      createdAt: item.createdAt || 0,
      updatedAt: item.updatedAt || 0,
      canRetry:
        item.status === 'failed' ||
        (item.status === 'pending' &&
          ((item.attempts || 0) > 0 || (typeof item.nextRetryAt === 'number' && item.nextRetryAt > now))),
    };

    if (item.status === 'completed') {
      completedCount++;
      completedEntries.push(entry);
      continue;
    }

    let bucket = entityStats.get(item.entity);
    if (!bucket) {
      bucket = {
        entity: item.entity,
        label: meta.label,
        isCritical: meta.isCritical,
        pendingCount: 0,
        processingCount: 0,
        failedCount: 0,
        totalActive: 0,
      };
      entityStats.set(item.entity, bucket);
    }

    bucket.totalActive++;
    if (item.status === 'pending') {
      pendingCount++;
      bucket.pendingCount++;
      if (typeof item.nextRetryAt === 'number' && item.nextRetryAt > now) {
        nextRetryAt =
          nextRetryAt === null ? item.nextRetryAt : Math.min(nextRetryAt, item.nextRetryAt);
      }
    } else if (item.status === 'processing') {
      processingCount++;
      bucket.processingCount++;
    } else if (item.status === 'failed') {
      failedCount++;
      bucket.failedCount++;
      if (item.errorKind === 'permanent') {
        permanentFailedCount++;
      }
    }

    activeEntries.push(entry);
  }

  const statusRank = (s: SyncQueueItem['status']) =>
    s === 'failed' ? 0 : s === 'processing' ? 1 : s === 'pending' ? 2 : 3;

  activeEntries.sort((a, b) => {
    const r = statusRank(a.status) - statusRank(b.status);
    if (r !== 0) return r;
    if (a.isCritical !== b.isCritical) return a.isCritical ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });

  completedEntries.sort((a, b) => b.updatedAt - a.updatedAt);

  const byEntity = Array.from(entityStats.values()).sort((a, b) => {
    if (a.failedCount !== b.failedCount) return b.failedCount - a.failedCount;
    if (a.isCritical !== b.isCritical) return a.isCritical ? -1 : 1;
    return b.totalActive - a.totalActive;
  });

  return {
    pendingCount,
    processingCount,
    failedCount,
    permanentFailedCount,
    completedCount,
    smsPendingCount,
    smsFailedCount,
    totalActive: pendingCount + processingCount + failedCount,
    nextRetryAt,
    byEntity,
    items: [...activeEntries, ...completedEntries.slice(0, limitCompleted)],
  };
}

/**
 * Remet immédiatement un élément précis de `syncQueue` en attente de synchronisation.
 */
export async function retryQueueItem(
  queueItemId: number,
  options?: { triggerSync?: () => Promise<unknown> }
): Promise<boolean> {
  const item = await db.syncQueue.get(queueItemId);
  if (!item || item.id === undefined || item.status === 'completed') {
    return false;
  }

  const now = Date.now();
  await db.syncQueue.update(item.id, {
    status: 'pending',
    attempts: 0,
    lastError: null,
    errorKind: null,
    nextRetryAt: null,
    updatedAt: now,
  });

  notifyTransferQueueChanged();
  if (options?.triggerSync && detectOnline()) {
    await options.triggerSync();
  }
  return true;
}

/**
 * Relance en lot les éléments en échec (ou en attente de backoff), avec filtrage optionnel par entité.
 */
export async function retryFailedQueueItems(options?: {
  entity?: SyncQueueItem['entity'] | 'all';
  includePermanent?: boolean;
  triggerSync?: () => Promise<unknown>;
  now?: number;
}): Promise<number> {
  const now = options?.now ?? Date.now();
  const targetEntity = options?.entity ?? 'all';
  const includePermanent = Boolean(options?.includePermanent);

  const candidates = await db.syncQueue
    .filter((item) => {
      if (item.id === undefined) return false;
      if (targetEntity !== 'all' && item.entity !== targetEntity) return false;
      if (item.status === 'failed') {
        if (item.errorKind === 'permanent' && !includePermanent) return false;
        return true;
      }
      if (item.status === 'pending' && typeof item.nextRetryAt === 'number' && item.nextRetryAt > now) {
        return true;
      }
      return false;
    })
    .toArray();

  if (candidates.length === 0) return 0;

  for (const item of candidates) {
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

  notifyTransferQueueChanged();
  if (options?.triggerSync && detectOnline()) {
    await options.triggerSync();
  }
  return candidates.length;
}

/**
 * Purge les entrées terminées (`completed`) des files locales `syncQueue` et `smsSyncQueue`.
 */
export async function purgeCompletedQueueItems(): Promise<number> {
  const [deletedMain, deletedSms] = await Promise.all([
    db.syncQueue.where('status').equals('completed').delete().catch(() => 0),
    db.smsSyncQueue.where('status').equals('completed').delete().catch(() => 0),
  ]);
  notifyTransferQueueChanged();
  return Number(deletedMain || 0) + Number(deletedSms || 0);
}
