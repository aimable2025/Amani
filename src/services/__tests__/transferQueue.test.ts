import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../lib/db';
import {
  initiateInterAgencyTransfer,
  updateInterAgencyTransferStatus,
} from '../EnterpriseOperationsService';
import {
  TRANSFER_QUEUE_MAX_BACKOFF_MS,
  cancelQueuedTransfer,
  computeBackoffDelayMs,
  enqueueTransferSync,
  formatRetryCountdown,
  getTransferQueueSnapshot,
  isTransientNetworkError,
  retryAllFailedTransfers,
  retryTransferSync,
  subscribeTransferQueue,
} from '../TransferQueueService';
import { AGENT_GOMA_1, DG_USER, resetFinancialTestDatabase } from './testHelpers';

describe('TransferQueueService — file d’attente hors-ligne des transferts', () => {
  beforeEach(async () => {
    await resetFinancialTestDatabase();
    Object.defineProperty(globalThis.navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifie correctement les erreurs réseau transitoires vs erreurs permanentes', () => {
    expect(isTransientNetworkError({ code: 'unavailable', message: 'Service unavailable' })).toBe(true);
    expect(isTransientNetworkError({ code: 'deadline-exceeded', message: 'Timeout' })).toBe(true);
    expect(isTransientNetworkError(new Error('Failed to fetch'))).toBe(true);
    expect(isTransientNetworkError(new Error('ERR_INTERNET_DISCONNECTED'))).toBe(true);

    expect(isTransientNetworkError({ code: 'permission-denied', message: 'Missing permissions' })).toBe(false);
    expect(isTransientNetworkError({ code: 'invalid-argument', message: 'Bad payload' })).toBe(false);
    expect(isTransientNetworkError(new Error('Validation métier refusée'))).toBe(false);
  });

  it('calcule un backoff exponentiel plafonné à 60 s', () => {
    expect(computeBackoffDelayMs(1)).toBe(2000);
    expect(computeBackoffDelayMs(2)).toBe(4000);
    expect(computeBackoffDelayMs(3)).toBe(8000);
    expect(computeBackoffDelayMs(4)).toBe(16000);
    expect(computeBackoffDelayMs(5)).toBe(32000);
    expect(computeBackoffDelayMs(6)).toBe(TRANSFER_QUEUE_MAX_BACKOFF_MS);
    expect(computeBackoffDelayMs(12)).toBe(TRANSFER_QUEUE_MAX_BACKOFF_MS);
  });

  it('enregistre un transfert hors-ligne de manière atomique et idempotente (anti double-clic)', async () => {
    const first = await initiateInterAgencyTransfer(
      {
        transferType: 'argent_physique',
        sourceAgencyId: 'ag-goma-1',
        sourceAgencyName: 'Agence Goma Centre',
        targetAgencyId: 'ag-bukavu-1',
        targetAgencyName: 'Agence Bukavu',
        amount: 1500,
        currency: 'USD',
        reason: 'Ravitaillement caisse hors ligne',
        idempotencyKey: 'idem-trf-001',
      },
      AGENT_GOMA_1
    );

    // Double soumission avec la même clé d'idempotence -> aucun doublon créé
    const second = await initiateInterAgencyTransfer(
      {
        transferType: 'argent_physique',
        sourceAgencyId: 'ag-goma-1',
        sourceAgencyName: 'Agence Goma Centre',
        targetAgencyId: 'ag-bukavu-1',
        targetAgencyName: 'Agence Bukavu',
        amount: 1500,
        currency: 'USD',
        reason: 'Ravitaillement caisse hors ligne',
        idempotencyKey: 'idem-trf-001',
      },
      AGENT_GOMA_1
    );

    expect(second.id).toBe(first.id);
    expect(await db.interAgencyTransfers.count()).toBe(1);

    const queueItems = await db.syncQueue
      .where('entity')
      .equals('interAgencyTransfer')
      .toArray();
    expect(queueItems).toHaveLength(1);
    expect(queueItems[0].operation).toBe('create');
    expect(queueItems[0].status).toBe('pending');
  });

  it('refuse un transfert avec un montant nul ou négatif', async () => {
    await expect(
      initiateInterAgencyTransfer(
        {
          transferType: 'argent_virtuel',
          sourceAgencyId: 'ag-goma-1',
          sourceAgencyName: 'Agence Goma Centre',
          targetAgencyId: 'ag-bukavu-1',
          targetAgencyName: 'Agence Bukavu',
          amount: 0,
          currency: 'USD',
          reason: 'Test invalide',
        },
        AGENT_GOMA_1
      )
    ).rejects.toThrow(/strictement supérieur à 0/i);
  });

  it('conserve l’opération create lors d’une mise à jour locale avant la première synchronisation', async () => {
    const trf = await initiateInterAgencyTransfer(
      {
        transferType: 'argent_physique',
        sourceAgencyId: 'ag-goma-1',
        sourceAgencyName: 'Agence Goma Centre',
        targetAgencyId: 'ag-bukavu-1',
        targetAgencyName: 'Agence Bukavu',
        amount: 500,
        currency: 'USD',
        reason: 'Transfert avant coupure',
      },
      AGENT_GOMA_1
    );

    // La Direction valide localement pendant que le create n'est pas encore parti
    await updateInterAgencyTransferStatus(trf.id, 'valide', DG_USER);

    const queueItems = await db.syncQueue
      .where('entity')
      .equals('interAgencyTransfer')
      .filter((i) => i.entityId === trf.id && i.status !== 'completed')
      .toArray();

    expect(queueItems).toHaveLength(1);
    expect(queueItems[0].operation).toBe('create');
    expect(queueItems[0].status).toBe('pending');
  });

  it('permet de réessayer un transfert en échec ou tous les échecs et notifie les abonnés', async () => {
    const trf = await initiateInterAgencyTransfer(
      {
        transferType: 'ravitaillement',
        sourceAgencyId: 'ag-goma-1',
        sourceAgencyName: 'Agence Goma Centre',
        targetAgencyId: 'ag-bukavu-1',
        targetAgencyName: 'Agence Bukavu',
        amount: 250000,
        currency: 'CDF',
        reason: 'Test retry',
      },
      AGENT_GOMA_1
    );

    const item = await db.syncQueue
      .where('entity')
      .equals('interAgencyTransfer')
      .first();
    await db.syncQueue.update(item!.id!, {
      status: 'failed',
      attempts: 4,
      errorKind: 'network',
      lastError: 'Connexion interrompue',
    });
    await db.interAgencyTransfers.update(trf.id, {
      syncStatus: 'error',
      syncError: 'Connexion interrompue',
    });

    const snapBefore = await getTransferQueueSnapshot({ agencyId: 'ag-goma-1' });
    expect(snapBefore.failedCount).toBe(1);
    expect(snapBefore.connectionState).toBe('unstable');

    const listener = vi.fn();
    const unsub = subscribeTransferQueue(listener);
    const triggerSync = vi.fn().mockResolvedValue({ processed: 1, errors: 0 });

    await retryTransferSync(trf.id, { triggerSync });
    expect(listener).toHaveBeenCalled();
    expect(triggerSync).toHaveBeenCalledTimes(1);

    const snapAfter = await getTransferQueueSnapshot({ agencyId: 'ag-goma-1' });
    expect(snapAfter.failedCount).toBe(0);
    expect(snapAfter.pendingCount).toBe(1);

    // Test retryAllFailedTransfers
    await db.syncQueue.update(item!.id!, {
      status: 'failed',
      attempts: 8,
      errorKind: 'network',
    });
    const resetCount = await retryAllFailedTransfers({ triggerSync });
    expect(resetCount).toBe(1);
    expect(triggerSync).toHaveBeenCalledTimes(2);
    unsub();
  });

  it('consolide les doublons dans syncQueue via enqueueTransferSync', async () => {
    await db.syncQueue.add({
      entity: 'interAgencyTransfer',
      entityId: 'trf-dup-1',
      operation: 'create',
      attempts: 2,
      status: 'pending',
      createdAt: 100,
      updatedAt: 100,
    });
    await db.syncQueue.add({
      entity: 'interAgencyTransfer',
      entityId: 'trf-dup-1',
      operation: 'update',
      attempts: 0,
      status: 'pending',
      createdAt: 200,
      updatedAt: 200,
    });

    await enqueueTransferSync('trf-dup-1', 'update');

    const active = await db.syncQueue
      .where('entity')
      .equals('interAgencyTransfer')
      .filter((i) => i.entityId === 'trf-dup-1' && i.status !== 'completed')
      .toArray();
    expect(active).toHaveLength(1);
    expect(active[0].status).toBe('pending');
    expect(active[0].attempts).toBe(0);
  });

  it('autorise l’annulation d’un transfert local non synchronisé mais bloque si déjà synchronisé', async () => {
    const trf = await initiateInterAgencyTransfer(
      {
        transferType: 'argent_physique',
        sourceAgencyId: 'ag-goma-1',
        sourceAgencyName: 'Agence Goma Centre',
        targetAgencyId: 'ag-bukavu-1',
        targetAgencyName: 'Agence Bukavu',
        amount: 300,
        currency: 'USD',
        reason: 'À annuler avant envoi',
      },
      AGENT_GOMA_1
    );

    const cancelled = await cancelQueuedTransfer(trf.id);
    expect(cancelled).toBe(true);
    expect(await db.interAgencyTransfers.get(trf.id)).toBeUndefined();

    // Transfert marqué synchronisé -> refus d'annulation
    const syncedTrf = await initiateInterAgencyTransfer(
      {
        transferType: 'argent_physique',
        sourceAgencyId: 'ag-goma-1',
        sourceAgencyName: 'Agence Goma Centre',
        targetAgencyId: 'ag-bukavu-1',
        targetAgencyName: 'Agence Bukavu',
        amount: 400,
        currency: 'USD',
        reason: 'Déjà parti',
      },
      AGENT_GOMA_1
    );
    await db.interAgencyTransfers.update(syncedTrf.id, { syncStatus: 'synced' });
    await expect(cancelQueuedTransfer(syncedTrf.id)).rejects.toThrow(/déjà synchronisé/i);
  });

  it('formate proprement le compte à rebours avant nouvelle tentative', () => {
    const now = 1_000_000;
    expect(formatRetryCountdown(null, now)).toBeNull();
    expect(formatRetryCountdown(now - 1000, now)).toBeNull();
    expect(formatRetryCountdown(now + 12_400, now)).toBe('dans 13s');
    expect(formatRetryCountdown(now + 75_000, now)).toBe('dans 2 min');
  });
});
