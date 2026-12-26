import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../lib/db';
import {
  getGlobalSyncQueueSnapshot,
  getSyncEntityMeta,
  purgeCompletedQueueItems,
  retryFailedQueueItems,
  retryQueueItem,
} from '../GlobalSyncQueueService';

describe('GlobalSyncQueueService — supervision multi-entités Offline-First', () => {
  beforeEach(async () => {
    await db.syncQueue.clear();
    await db.smsSyncQueue.clear();
    vi.stubGlobal('navigator', { onLine: true });
  });

  it('regroupe les éléments par entité et priorise les échecs critiques', async () => {
    const now = Date.now();
    await db.syncQueue.bulkAdd([
      {
        entity: 'chatMessage',
        entityId: 'msg-1',
        operation: 'create',
        status: 'pending',
        attempts: 0,
        createdAt: now - 1000,
        updatedAt: now - 1000,
      },
      {
        entity: 'financialTransaction',
        entityId: 'tx-1',
        operation: 'create',
        status: 'failed',
        errorKind: 'network',
        attempts: 5,
        lastError: 'timeout',
        createdAt: now - 2000,
        updatedAt: now - 500,
      },
      {
        entity: 'report',
        entityId: 'rep-1',
        operation: 'update',
        status: 'failed',
        errorKind: 'permanent',
        attempts: 1,
        lastError: 'permission-denied',
        createdAt: now - 3000,
        updatedAt: now - 200,
      },
      {
        entity: 'operation',
        entityId: 'op-done',
        operation: 'create',
        status: 'completed',
        attempts: 1,
        createdAt: now - 4000,
        updatedAt: now - 100,
      },
    ]);

    const snap = await getGlobalSyncQueueSnapshot({ now });
    expect(snap.totalActive).toBe(3);
    expect(snap.failedCount).toBe(2);
    expect(snap.permanentFailedCount).toBe(1);
    expect(snap.pendingCount).toBe(1);
    expect(snap.completedCount).toBe(1);
    expect(snap.byEntity.map((e) => e.entity)).toEqual([
      'financialTransaction',
      'report',
      'chatMessage',
    ]);
    expect(getSyncEntityMeta('financialTransaction').isCritical).toBe(true);
    expect(getSyncEntityMeta('chatMessage').isCritical).toBe(false);
    // Les éléments en échec apparaissent en tête
    expect(snap.items[0].status).toBe('failed');
    expect(snap.items[1].status).toBe('failed');
    expect(snap.items[2].status).toBe('pending');
  });

  it('relance uniquement un élément ciblé ou une entité spécifique sans toucher aux erreurs permanentes par défaut', async () => {
    const now = Date.now();
    const txId = (await db.syncQueue.add({
      entity: 'financialTransaction',
      entityId: 'tx-net',
      operation: 'create',
      status: 'failed',
      errorKind: 'network',
      attempts: 5,
      lastError: 'offline',
      createdAt: now,
      updatedAt: now,
    })) as number;
    const permId = (await db.syncQueue.add({
      entity: 'report',
      entityId: 'rep-perm',
      operation: 'create',
      status: 'failed',
      errorKind: 'permanent',
      attempts: 1,
      lastError: 'permission-denied',
      createdAt: now,
      updatedAt: now,
    })) as number;

    const triggerSync = vi.fn().mockResolvedValue(undefined);
    const retried = await retryFailedQueueItems({ triggerSync, now });
    expect(retried).toBe(1);
    expect(triggerSync).toHaveBeenCalledTimes(1);

    const txAfter = await db.syncQueue.get(txId);
    const permAfter = await db.syncQueue.get(permId);
    expect(txAfter?.status).toBe('pending');
    expect(txAfter?.attempts).toBe(0);
    expect(permAfter?.status).toBe('failed');

    // Relance unitaire explicite de l'élément permanent
    const ok = await retryQueueItem(permId);
    expect(ok).toBe(true);
    expect((await db.syncQueue.get(permId))?.status).toBe('pending');
  });

  it('purge les éléments terminés de syncQueue et smsSyncQueue', async () => {
    const now = Date.now();
    await db.syncQueue.bulkAdd([
      {
        entity: 'operation',
        entityId: 'op-1',
        operation: 'create',
        status: 'completed',
        attempts: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        entity: 'operation',
        entityId: 'op-2',
        operation: 'create',
        status: 'pending',
        attempts: 0,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const deleted = await purgeCompletedQueueItems();
    expect(deleted).toBe(1);
    const remaining = await db.syncQueue.toArray();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].entityId).toBe('op-2');
  });
});
