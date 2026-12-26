import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  type QueryConstraint,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/db';
import { auth, firestore, isFirebaseConfigured } from '../lib/firebase';
import type {
  SyncQueueItem,
  Billetage,
  LocalReport,
  LocalChatMessage,
  LocalBroadcast,
  LocalDebt,
  LocalInterAgencyTransfer,
  LocalSalaryRecord,
  LocalSalaryClaim,
  LocalSalaryAdvance,
  LocalCashSession,
} from '../lib/db';
import type { Bordereau, Operation, OperationAssignment } from '../types/operation';
import type { ExchangeCommissionPolicy, ExchangeRateRecord } from '../types/exchange';
import type { ClientOrder } from '../types/clientOrder';
import type { AppUser } from '../types/auth';
import type {
  AgentFundStock,
  CashHandover,
  CreditDelegationScope,
  FinancialAnomaly,
  FinancialLedgerEntry,
  FinancialTransaction,
  PhysicalInventory,
  ReconciliationRecord,
  ReplenishmentRequest,
} from '../types/financialSupervision';
import {
  buildStockId,
  recalculateAgentStockFromLedger,
  reconcileAndPersistAgentStock,
  roundCurrency,
  sanitizeForFirestore,
} from './FinancialLedgerService';
import { raiseFinancialAnomaly } from './AnomalyDetectionService';
import {
  mirrorDexieUsersToLocalStorage,
  normalizeTimestampMs,
  sanitizeUserUpdatePayload,
  toLocalUserRecord,
} from './UserDatabaseService';
import {
  AGENCIES_COLLECTION,
  mirrorDexieAgenciesToLocalStorage,
  sanitizeAgencyWritePayload,
  toLocalAgencyRecord,
} from './AgencyDatabaseService';
import {
  TRANSFER_MAX_RETRY_ATTEMPTS,
  computeBackoffDelayMs,
  isTransientNetworkError,
  notifyTransferQueueChanged,
} from './TransferQueueService';

const SYNC_INTERVAL_MS = 10000;
const MAX_ATTEMPTS = 5;

/**
 * Politique de préservation des quotas Firestore :
 * - Push de la file hors-ligne (si des éléments existent) : toutes les 10 s (0 lecture si vide)
 * - Pull des collections opérationnelles : max 1 fois / 60 s (ou sur action manuelle / reconnexion)
 * - Pull des référentiels peu volatiles (agences, utilisateurs, taux, politiques, salaires) : max 1 fois / 5 min
 */
export const SYNC_QUOTA_CONFIG = {
  PUSH_INTERVAL_MS: SYNC_INTERVAL_MS,
  OPERATIONAL_PULL_INTERVAL_MS: 60_000,
  REFERENCE_PULL_INTERVAL_MS: 300_000,
} as const;

export interface PullDecisionOptions {
  now: number;
  lastPullAt: number;
  minIntervalMs: number;
  force?: boolean;
  isHidden?: boolean;
}

export function shouldRunSyncPull(options: PullDecisionOptions): boolean {
  const { now, lastPullAt, minIntervalMs, force = false, isHidden = false } = options;
  if (force) return true;
  if (isHidden) return false;
  if (lastPullAt <= 0) return true;
  return now - lastPullAt >= minIntervalMs;
}

let isSyncing = false;
let syncIntervalId: ReturnType<typeof setInterval> | null = null;
let lastOperationalPullAt = 0;
let lastReferencePullAt = 0;

export function resetSyncPullScheduleForTests(): void {
  lastOperationalPullAt = 0;
  lastReferencePullAt = 0;
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

async function isPendingDelete(entity: string, entityId: string): Promise<boolean> {
  try {
    const count = await db.syncQueue
      .where('status')
      .anyOf('pending', 'processing')
      .filter((item) => item.entity === entity && item.entityId === entityId && item.operation === 'delete')
      .count();
    return count > 0;
  } catch {
    return false;
  }
}

async function hasPendingSyncEntry(entity: string, entityId: string): Promise<boolean> {
  try {
    const count = await db.syncQueue
      .where('status')
      .anyOf('pending', 'processing', 'failed')
      .filter((item) => item.entity === entity && item.entityId === entityId)
      .count();
    return count > 0;
  } catch {
    return false;
  }
}

function getSessionUserContext(): { uid: string | null; role: string | null; agencyId: string | null } {
  const fbUid = auth?.currentUser?.uid ?? null;
  try {
    const raw = localStorage.getItem('ets_amani_session_user');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppUser>;
      return {
        uid: fbUid || parsed.uid || null,
        role: parsed.role || null,
        agencyId: parsed.agencyId || null,
      };
    }
  } catch {
    // ignore
  }
  return { uid: fbUid, role: null, agencyId: null };
}

async function getDocsOrderedFallback(
  colName: string,
  constraints: QueryConstraint[],
  limitCount: number,
  orderField = 'updatedAt'
) {
  try {
    return await getDocs(
      query(collection(firestore, colName), ...constraints, orderBy(orderField, 'desc'), limit(limitCount))
    );
  } catch {
    return await getDocs(query(collection(firestore, colName), ...constraints, limit(limitCount)));
  }
}

async function pullRemoteDataToLocal(options?: {
  force?: boolean;
  includeReference?: boolean;
}): Promise<{ pulledOperational: boolean; pulledReference: boolean }> {
  if (!isFirebaseConfigured || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { pulledOperational: false, pulledReference: false };
  }

  const now = Date.now();
  const force = Boolean(options?.force);
  const hidden = isDocumentHidden();

  const shouldPullOperational = shouldRunSyncPull({
    now,
    lastPullAt: lastOperationalPullAt,
    minIntervalMs: SYNC_QUOTA_CONFIG.OPERATIONAL_PULL_INTERVAL_MS,
    force,
    isHidden: hidden,
  });

  if (!shouldPullOperational) {
    return { pulledOperational: false, pulledReference: false };
  }

  const shouldPullReference =
    options?.includeReference === true ||
    shouldRunSyncPull({
      now,
      lastPullAt: lastReferencePullAt,
      minIntervalMs: SYNC_QUOTA_CONFIG.REFERENCE_PULL_INTERVAL_MS,
      force,
      isHidden: hidden,
    });

  const sessionCtx = getSessionUserContext();
  if (!sessionCtx.uid) {
    return { pulledOperational: false, pulledReference: false };
  }
  const isExternal = sessionCtx.role === 'client' || sessionCtx.role === 'abonne';
  const isGlobalSupervisor =
    sessionCtx.role === 'directeur_general' || sessionCtx.role === 'administrateur_systeme';

  // Marquer l'horodatage dès le départ pour éviter les rafales concurrentes en cas de lenteur réseau
  lastOperationalPullAt = now;
  if (shouldPullReference) {
    lastReferencePullAt = now;
  }

  // 1. Hydratation descendante des opérations (filtrée par rôle pour éviter PERMISSION_DENIED)
  try {
    const opsSnapshots = isExternal
      ? await Promise.all([
          getDocsOrderedFallback('operations', [where('clientUid', '==', sessionCtx.uid)], 100).catch(
            () => null
          ),
          getDocsOrderedFallback('operations', [where('createdBy', '==', sessionCtx.uid)], 100).catch(
            () => null
          ),
        ])
      : !isGlobalSupervisor && sessionCtx.agencyId
        ? [
            await getDocsOrderedFallback(
              'operations',
              [where('agencyId', '==', sessionCtx.agencyId)],
              200
            ),
          ]
        : [await getDocsOrderedFallback('operations', [], 200)];

    for (const opsSnap of opsSnapshots) {
      if (!opsSnap) continue;
      for (const docSnap of opsSnap.docs) {
        const remoteData = docSnap.data() as Operation;
        const id = remoteData.id || docSnap.id;
        if (await isPendingDelete('operation', id)) continue;

        const localExisting = await db.operations.get(id);
        const remoteUpdatedAt = Number(remoteData.updatedAt || 0);
        const localUpdatedAt = Number(localExisting?.updatedAt || 0);

        if (
          !localExisting ||
          localExisting.syncStatus !== 'pending' ||
          remoteUpdatedAt > localUpdatedAt
        ) {
          await db.operations.put({
            ...remoteData,
            id,
            syncStatus: 'synced',
          });
        }
      }
    }
  } catch {
    // Silencieux si hors-ligne ou règles restreintes pour le rôle courant
  }

  // 2. Hydratation descendante des affectations d'opérations
  try {
    const assignSnap = await getDocs(query(collection(firestore, 'operationAssignments'), limit(200)));
    for (const docSnap of assignSnap.docs) {
      const remoteData = docSnap.data() as OperationAssignment;
      const id = remoteData.id || docSnap.id;
      if (await isPendingDelete('operationAssignment', id)) continue;

      const localExisting = await db.operationAssignments.get(id);
      const remoteUpdatedAt = Number(remoteData.updatedAt || 0);
      const localUpdatedAt = Number(localExisting?.updatedAt || 0);

      if (
        !localExisting ||
        localExisting.syncStatus !== 'pending' ||
        remoteUpdatedAt > localUpdatedAt
      ) {
        await db.operationAssignments.put({
          ...remoteData,
          id,
          syncStatus: 'synced',
        });
      }
    }
  } catch {
    // Silencieux
  }

  // 2b. Hydratation descendante des bordereaux opérationnels
  if (!isExternal) {
    try {
      const bordereauxSnap =
        !isGlobalSupervisor && sessionCtx.agencyId
          ? await getDocsOrderedFallback(
              'bordereaux',
              [where('agencyId', '==', sessionCtx.agencyId)],
              150
            )
          : await getDocsOrderedFallback('bordereaux', [], 150);

      for (const docSnap of bordereauxSnap.docs) {
        const remoteData = docSnap.data() as Bordereau;
        const id = remoteData.id || docSnap.id;
        if (await isPendingDelete('bordereau', id)) continue;

        const localExisting = await db.bordereaux.get(id);
        const remoteUpdatedAt = Number(remoteData.updatedAt || 0);
        const localUpdatedAt = Number(localExisting?.updatedAt || 0);

        if (
          !localExisting ||
          localExisting.syncStatus !== 'pending' ||
          remoteUpdatedAt > localUpdatedAt
        ) {
          await db.bordereaux.put({
            ...remoteData,
            id,
            syncStatus: 'synced',
          });
        }
      }
    } catch {
      // Silencieux
    }
  }

  // 3. Hydratation descendante des billetages
  try {
    const billSnap = isExternal
      ? await getDocsOrderedFallback('billetages', [where('userId', '==', sessionCtx.uid)], 100)
      : !isGlobalSupervisor && sessionCtx.agencyId
        ? await getDocsOrderedFallback(
            'billetages',
            [where('agencyId', '==', sessionCtx.agencyId)],
            150
          )
        : await getDocsOrderedFallback('billetages', [], 150);
    for (const docSnap of billSnap.docs) {
      const raw = docSnap.data();
      const id = (raw.id as string) || docSnap.id;
      if (await isPendingDelete('billetage', id)) continue;

      const localExisting = await db.billetages.get(id);
      const remoteUpdatedAt = Number(raw.updatedAt || 0);
      const localUpdatedAt = Number(localExisting?.updatedAt || 0);

      if (
        !localExisting ||
        localExisting.syncStatus !== 'pending' ||
        remoteUpdatedAt > localUpdatedAt
      ) {
        const billetageRow: Billetage = {
          id,
          type: raw.type === 'personal' ? 'personal' : 'business',
          userId: String(raw.userId || ''),
          agencyId: raw.agencyId ? String(raw.agencyId) : null,
          currency: String(raw.currency || 'USD'),
          calculatedTotal: Number(raw.calculatedTotal || 0),
          declaredAmount: raw.declaredAmount !== undefined ? raw.declaredAmount : null,
          discrepancy: raw.discrepancy !== undefined ? raw.discrepancy : null,
          status: raw.status || 'completed',
          syncStatus: 'synced',
          transactionId: raw.transactionId ?? null,
          reference: raw.reference ?? null,
          createdAt: Number(raw.createdAt || Date.now()),
          updatedAt: Number(raw.updatedAt || Date.now()),
        };
        await db.billetages.put(billetageRow);
      }
    }
  } catch {
    // Silencieux
  }

  // 4. Hydratation descendante des rapports (reports)
  try {
    const repSnap = await getDocs(query(collection(firestore, 'reports'), limit(150)));
    for (const docSnap of repSnap.docs) {
      const remoteData = docSnap.data() as LocalReport;
      const id = remoteData.id || docSnap.id;
      if (await isPendingDelete('report', id)) continue;

      const localExisting = await db.reports.get(id);
      const remoteUpdatedAt = Number(remoteData.updatedAt || 0);
      const localUpdatedAt = Number(localExisting?.updatedAt || 0);

      if (
        !localExisting ||
        localExisting.syncStatus !== 'pending' ||
        remoteUpdatedAt > localUpdatedAt
      ) {
        await db.reports.put({
          ...remoteData,
          id,
          syncStatus: 'synced',
        });
      }
    }
  } catch {
    // Silencieux
  }

  // 5. Hydratation descendante des messages du chat (messages)
  try {
    const msgSnap = await getDocs(query(collection(firestore, 'messages'), limit(300)));
    for (const docSnap of msgSnap.docs) {
      const remoteData = docSnap.data() as LocalChatMessage;
      const id = remoteData.id || docSnap.id;
      if (await isPendingDelete('chatMessage', id)) continue;

      const localExisting = await db.chatMessages.get(id);
      if (!localExisting) {
        await db.chatMessages.put({
          ...remoteData,
          id,
          syncStatus: 'synced',
        });
      } else if (localExisting.syncStatus !== 'pending') {
        await db.chatMessages.put({
          ...remoteData,
          id,
          syncStatus: 'synced',
        });
      } else {
        // En attente : fusionner lectures et réactions distantes
        const mergedReactions = { ...(remoteData.reactions || {}), ...(localExisting.reactions || {}) };
        const mergedReadBy = Array.from(new Set([...(remoteData.readBy || []), ...(localExisting.readBy || [])]));
        await db.chatMessages.update(id, {
          reactions: mergedReactions,
          readBy: mergedReadBy,
        });
      }
    }
  } catch {
    // Silencieux
  }

  // 6. Hydratation descendante des diffusions / annonces (notifications)
  try {
    const notifSnap = await getDocs(query(collection(firestore, 'notifications'), limit(100)));
    for (const docSnap of notifSnap.docs) {
      const remoteData = docSnap.data() as LocalBroadcast;
      const id = remoteData.id || docSnap.id;
      if (await isPendingDelete('broadcast', id)) continue;

      const localExisting = await db.broadcasts.get(id);
      const remoteUpdatedAt = Number(remoteData.updatedAt || 0);
      const localUpdatedAt = Number(localExisting?.updatedAt || 0);

      if (
        !localExisting ||
        localExisting.syncStatus !== 'pending' ||
        remoteUpdatedAt > localUpdatedAt
      ) {
        await db.broadcasts.put({
          ...remoteData,
          id,
          syncStatus: 'synced',
        });
      }
    }
  } catch {
    // Silencieux
  }

  // 6b. Hydratation descendante des taux de change officiels (référentiel — throttlé 5 min)
  if (shouldPullReference) {
    try {
      const rateSnap = await getDocsOrderedFallback('exchangeRates', [], 150);
      for (const d of rateSnap.docs) {
        const remote = d.data() as ExchangeRateRecord;
        const id = remote.id || d.id;
        if (await isPendingDelete('exchangeRate', id)) continue;
        const local = await db.exchangeRates.get(id);
        const remoteUpdated = Number(remote.updatedAt || 0);
        const localUpdated = Number(local?.updatedAt || 0);
        if (!local || local.syncStatus !== 'pending' || remoteUpdated > localUpdated) {
          await db.exchangeRates.put({
            ...remote,
            id,
            syncStatus: 'synced',
          });
        }
      }
    } catch {
      // Silencieux si hors-ligne ou règles restreintes
    }
  }

  // 7. Hydratation descendante des dettes (debts)
  try {
    const debtSnap = await getDocs(query(collection(firestore, 'debts'), limit(150)));
    for (const docSnap of debtSnap.docs) {
      const remoteData = docSnap.data() as LocalDebt;
      const id = remoteData.id || docSnap.id;
      if (await isPendingDelete('debt', id)) continue;

      const localExisting = await db.debts.get(id);
      const remoteUpdatedAt = Number(remoteData.updatedAt || 0);
      const localUpdatedAt = Number(localExisting?.updatedAt || 0);

      if (
        !localExisting ||
        localExisting.syncStatus !== 'pending' ||
        remoteUpdatedAt > localUpdatedAt
      ) {
        await db.debts.put({
          ...remoteData,
          id,
          syncStatus: 'synced',
        });
      }
    }
  } catch {
    // Silencieux
  }

  // 8. Hydratation descendante des transferts inter-agences (interAgencyTransfers)
  try {
    const trfSnap = await getDocs(query(collection(firestore, 'interAgencyTransfers'), limit(150)));
    for (const docSnap of trfSnap.docs) {
      const remoteData = docSnap.data() as LocalInterAgencyTransfer;
      const id = remoteData.id || docSnap.id;
      if (await isPendingDelete('interAgencyTransfer', id)) continue;
      // Préserver les transferts modifiés/créés localement en attente ou en erreur de synchro
      if (await hasPendingSyncEntry('interAgencyTransfer', id)) continue;

      const localExisting = await db.interAgencyTransfers.get(id);
      const remoteUpdatedAt = Number(remoteData.updatedAt || 0);
      const localUpdatedAt = Number(localExisting?.updatedAt || 0);

      if (
        !localExisting ||
        (localExisting.syncStatus !== 'pending' && localExisting.syncStatus !== 'error') ||
        remoteUpdatedAt > localUpdatedAt
      ) {
        await db.interAgencyTransfers.put({
          ...remoteData,
          id,
          syncError: null,
          syncStatus: 'synced',
        });
      }
    }
  } catch {
    // Silencieux
  }

  // 9-11. Hydratation descendante des salaires, réclamations et avances (throttlé 5 min)
  if (shouldPullReference) {
    // 9. Salaires (salaries) avec préservation des décisions DG plus récentes
    try {
      const salSnap = await getDocs(query(collection(firestore, 'salaries'), limit(250)));
      for (const docSnap of salSnap.docs) {
        const remoteData = docSnap.data() as LocalSalaryRecord;
        const id = remoteData.id || docSnap.id;
        if (await isPendingDelete('salary', id)) continue;

        const localExisting = await db.salaries.get(id);
        if (
          !localExisting ||
          localExisting.syncStatus !== 'pending' ||
          (remoteData.updatedAt && remoteData.updatedAt > localExisting.updatedAt)
        ) {
          await db.salaries.put({
            ...remoteData,
            id,
            syncStatus: 'synced',
          });
        }
      }
    } catch {
      // Silencieux
    }

    // 10. Réclamations salariales (salaryClaims)
    try {
      const clmSnap = await getDocs(query(collection(firestore, 'salaryClaims'), limit(150)));
      for (const docSnap of clmSnap.docs) {
        const remoteData = docSnap.data() as LocalSalaryClaim;
        const id = remoteData.id || docSnap.id;
        if (await isPendingDelete('salaryClaim', id)) continue;

        const localExisting = await db.salaryClaims.get(id);
        if (
          !localExisting ||
          localExisting.syncStatus !== 'pending' ||
          (remoteData.updatedAt && remoteData.updatedAt > localExisting.updatedAt)
        ) {
          await db.salaryClaims.put({
            ...remoteData,
            id,
            syncStatus: 'synced',
          });
        }
      }
    } catch {
      // Silencieux
    }

    // 11. Demandes d'avance sur salaire (salaryAdvances)
    try {
      const advSnap = await getDocs(query(collection(firestore, 'salaryAdvances'), limit(150)));
      for (const docSnap of advSnap.docs) {
        const remoteData = docSnap.data() as LocalSalaryAdvance;
        const id = remoteData.id || docSnap.id;
        if (await isPendingDelete('salaryAdvance', id)) continue;

        const localExisting = await db.salaryAdvances.get(id);
        if (
          !localExisting ||
          localExisting.syncStatus !== 'pending' ||
          (remoteData.updatedAt && remoteData.updatedAt > localExisting.updatedAt)
        ) {
          await db.salaryAdvances.put({
            ...remoteData,
            id,
            syncStatus: 'synced',
          });
        }
      }
    } catch {
      // Silencieux
    }
  }

  // 12. Hydratation descendante des commandes & réclamations clients/abonnés (clientOrders)
  try {
    const orderSnapshots = isExternal
      ? [
          await getDocs(
            query(
              collection(firestore, 'clientOrders'),
              where('authorUid', '==', sessionCtx.uid),
              limit(150)
            )
          ),
        ]
      : sessionCtx.role === 'agent'
        ? await Promise.all([
            getDocs(
              query(
                collection(firestore, 'clientOrders'),
                where('assignedAgentId', '==', sessionCtx.uid),
                limit(150)
              )
            ).catch(() => null),
            ...(sessionCtx.agencyId
              ? [
                  getDocs(
                    query(
                      collection(firestore, 'clientOrders'),
                      where('agencyId', '==', sessionCtx.agencyId),
                      where('assignedAgentId', '==', null),
                      limit(150)
                    )
                  ).catch(() => null),
                ]
              : []),
          ])
        : sessionCtx.role === 'administrateur_agence' && sessionCtx.agencyId
          ? [
              await getDocs(
                query(
                  collection(firestore, 'clientOrders'),
                  where('agencyId', '==', sessionCtx.agencyId),
                  limit(200)
                )
              ),
            ]
          : isGlobalSupervisor
            ? [await getDocs(query(collection(firestore, 'clientOrders'), limit(250)))]
            : [];

    for (const orderSnap of orderSnapshots) {
      if (!orderSnap) continue;
      for (const docSnap of orderSnap.docs) {
        const remoteData = docSnap.data() as ClientOrder;
        const id = remoteData.id || docSnap.id;
        const localExisting = await db.clientOrders.get(id);
        const remoteUpdatedAt = Number(remoteData.updatedAt || 0);
        const localUpdatedAt = Number(localExisting?.updatedAt || 0);

        if (
          !localExisting ||
          localExisting.syncStatus !== 'pending' ||
          remoteUpdatedAt > localUpdatedAt
        ) {
          await db.clientOrders.put({
            ...remoteData,
            id,
            comments: Array.isArray(remoteData.comments) ? remoteData.comments : [],
            history: Array.isArray(remoteData.history) ? remoteData.history : [],
            syncStatus: 'synced',
          });
        }
      }
    }
  } catch {
    // Silencieux si hors-ligne ou règles restreintes
  }

  // 10. Hydratation descendante Supervision Financière & Crédits Virtuels (strictement hors Client/Abonné)
  if (!isExternal && sessionCtx.role) {
    const pullScopedFinancialCollection = async <T extends { id?: string; updatedAt?: number }>(
      colName: string,
      table: {
        get: (id: string) => Promise<(T & { syncStatus?: string }) | undefined>;
        put: (val: T) => Promise<unknown>;
      },
      extraFilterField?: 'agentId' | 'delegateUid'
    ): Promise<T[]> => {
      const pulled: T[] = [];
      try {
        let snap;
        if (isGlobalSupervisor) {
          snap = await getDocsOrderedFallback(colName, [], 250);
        } else if (sessionCtx.role === 'administrateur_agence' && sessionCtx.agencyId) {
          snap = await getDocsOrderedFallback(
            colName,
            [where('agencyId', '==', sessionCtx.agencyId)],
            200
          );
        } else if (sessionCtx.role === 'agent') {
          if (extraFilterField === 'delegateUid') return pulled;
          snap = await getDocsOrderedFallback(
            colName,
            [where('agentId', '==', sessionCtx.uid)],
            200
          );
        } else {
          return pulled;
        }
        for (const d of snap.docs) {
          const remote = d.data() as T & { syncStatus?: string; syncLifecycle?: string };
          const id = remote.id || d.id;
          const local = await table.get(id);
          const remoteUpdated = Number(remote.updatedAt || 0);
          const localUpdated = Number(local?.updatedAt || 0);
          if (
            !local ||
            (local.syncStatus !== 'pending' && local.syncStatus !== 'conflict') ||
            remoteUpdated > localUpdated
          ) {
            const merged = {
              ...remote,
              id,
              syncStatus: 'synced',
            } as T;
            await table.put(merged);
            pulled.push(merged);
          }
        }
      } catch {
        // Silencieux si offline ou permissions restreintes
      }
      return pulled;
    };

    const pulledLedger = await pullScopedFinancialCollection<FinancialLedgerEntry>(
      'financialLedger',
      db.financialLedger
    );
    await pullScopedFinancialCollection<AgentFundStock>('agentFundStocks', db.agentFundStocks);
    await pullScopedFinancialCollection<FinancialTransaction>(
      'financialTransactions',
      db.financialTransactions
    );
    await pullScopedFinancialCollection<ReplenishmentRequest>(
      'replenishmentRequests',
      db.replenishmentRequests
    );
    await pullScopedFinancialCollection<CashHandover>('cashHandovers', db.cashHandovers);
    await pullScopedFinancialCollection<ReconciliationRecord>(
      'reconciliationRecords',
      db.reconciliationRecords
    );
    await pullScopedFinancialCollection<FinancialAnomaly>(
      'financialAnomalies',
      db.financialAnomalies
    );
    await pullScopedFinancialCollection<PhysicalInventory>(
      'physicalInventories',
      db.physicalInventories
    );
    await pullScopedFinancialCollection<CreditDelegationScope>(
      'financialDelegations',
      db.financialDelegations,
      'delegateUid'
    );

    // 10b. Hydratation descendante des sessions de caisse journalières
    try {
      const csSnap = isGlobalSupervisor
        ? await getDocsOrderedFallback('cashSessions', [], 200)
        : sessionCtx.role === 'administrateur_agence' && sessionCtx.agencyId
          ? await getDocsOrderedFallback(
              'cashSessions',
              [where('agencyId', '==', sessionCtx.agencyId)],
              150
            )
          : await getDocsOrderedFallback(
              'cashSessions',
              [where('cashierUid', '==', sessionCtx.uid)],
              100
            );
      for (const d of csSnap.docs) {
        const remote = d.data() as LocalCashSession;
        const id = remote.id || d.id;
        const local = await db.cashSessions.get(id);
        const remoteUpdated = Number(remote.updatedAt || 0);
        const localUpdated = Number(local?.updatedAt || 0);
        if (!local || local.syncStatus !== 'pending' || remoteUpdated > localUpdated) {
          await db.cashSessions.put({
            ...remote,
            id,
            syncStatus: 'synced',
          });
        }
      }
    } catch {
      // Silencieux si hors-ligne ou règles restreintes
    }

    // 10c. Hydratation descendante des politiques de commissions DG (référentiel — throttlé 5 min)
    if (shouldPullReference) {
      try {
        const policySnap = await getDocsOrderedFallback('exchangePolicies', [], 150);
        for (const d of policySnap.docs) {
          const remote = d.data() as ExchangeCommissionPolicy;
          const id = remote.id || d.id;
          if (await isPendingDelete('exchangePolicy', id)) continue;
          const local = await db.exchangePolicies.get(id);
          const remoteUpdated = Number(remote.updatedAt || 0);
          const localUpdated = Number(local?.updatedAt || 0);
          if (!local || local.syncStatus !== 'pending' || remoteUpdated > localUpdated) {
            await db.exchangePolicies.put({
              ...remote,
              id,
              syncStatus: 'synced',
            });
          }
        }
      } catch {
        // Silencieux si hors-ligne ou règles restreintes
      }
    }

    // Recalcul déterministe des stocks affectés par de nouvelles écritures distantes
    const affectedPairs = new Map<string, FinancialLedgerEntry>();
    for (const entry of pulledLedger) {
      affectedPairs.set(`${entry.agentId}_${entry.currency}`, entry);
    }
    for (const entry of affectedPairs.values()) {
      await reconcileAndPersistAgentStock({
        agentId: entry.agentId,
        agentName: entry.agentName,
        agencyId: entry.agencyId,
        agencyName: entry.agencyName,
        currency: entry.currency,
      });
    }
  }

  // 11. Hydratation descendante de la base de données utilisateurs (référentiel — throttlé 5 min)
  if (
    shouldPullReference &&
    (isGlobalSupervisor || (sessionCtx.role === 'administrateur_agence' && sessionCtx.agencyId))
  ) {
    try {
      const usersQuery = isGlobalSupervisor
        ? query(collection(firestore, 'users'), limit(500))
        : query(
            collection(firestore, 'users'),
            where('agencyId', '==', sessionCtx.agencyId),
            limit(300)
          );
      const usersSnap = await getDocs(usersQuery);
      const pullTs = Date.now();
      for (const docSnap of usersSnap.docs) {
        const data = docSnap.data() as Record<string, unknown>;
        const localExisting = await db.users.get(docSnap.id);
        const remoteUpdated = normalizeTimestampMs(data.updatedAt);
        if (
          !localExisting ||
          localExisting.syncStatus !== 'pending' ||
          remoteUpdated > localExisting.updatedAt
        ) {
          const rec = toLocalUserRecord(docSnap.id, { ...data, lastSyncedAt: pullTs }, 'synced');
          await db.users.put(rec);
        }
      }
      await mirrorDexieUsersToLocalStorage().catch(() => {});
    } catch {
      // Silencieux si hors-ligne ou règles restreintes
    }
  }

  // 12. Hydratation descendante de la base de données des agences (référentiel — throttlé 5 min)
  if (shouldPullReference) {
    try {
      const agenciesSnap = await getDocs(
        query(collection(firestore, AGENCIES_COLLECTION), limit(250))
      );
      const pullTs = Date.now();
      for (const docSnap of agenciesSnap.docs) {
        if (await isPendingDelete('agency', docSnap.id)) continue;
        const data = docSnap.data() as Record<string, unknown>;
        const localExisting = await db.agencies.get(docSnap.id);
        const remoteUpdated = normalizeTimestampMs(data.updatedAt);
        if (
          !localExisting ||
          localExisting.syncStatus !== 'pending' ||
          remoteUpdated > localExisting.updatedAt
        ) {
          const rec = toLocalAgencyRecord(
            docSnap.id,
            { ...data, lastSyncedAt: pullTs },
            'synced'
          );
          await db.agencies.put(rec);
        }
      }
      await mirrorDexieAgenciesToLocalStorage().catch(() => {});
    } catch {
      // Silencieux si hors-ligne ou règles restreintes
    }
  }

  return { pulledOperational: true, pulledReference: shouldPullReference };
}

async function markOfflineEntryAsConflict(params: {
  entry: FinancialLedgerEntry;
  reason: string;
  observedVirtual: number;
  observedCash: number;
}): Promise<void> {
  const { entry, reason, observedVirtual, observedCash } = params;
  const now = Date.now();
  await db.financialLedger.update(entry.id, {
    syncLifecycle: 'en_conflit',
    syncStatus: 'conflict',
    conflictReason: reason,
    updatedAt: now,
  });

  if (entry.linkedTransactionId) {
    const linkedTx = await db.financialTransactions.get(entry.linkedTransactionId);
    if (linkedTx) {
      await db.financialTransactions.update(linkedTx.id, {
        status: 'en_conflit',
        syncLifecycle: 'en_conflit',
        syncStatus: 'conflict',
        conflictDetails: reason,
        updatedAt: now,
      });
    }
  }

  await reconcileAndPersistAgentStock({
    agentId: entry.agentId,
    agentName: entry.agentName,
    agencyId: entry.agencyId,
    agencyName: entry.agencyName,
    currency: entry.currency,
  });

  await raiseFinancialAnomaly({
    dedupKey: `offline-conflict:${entry.id}`,
    anomalyType:
      entry.virtualCreditDelta < 0 ? 'tentative_credit_insuffisant' : 'solde_incoherent',
    severity: 'elevee',
    agentId: entry.agentId,
    agentName: entry.agentName,
    agencyId: entry.agencyId,
    agencyName: entry.agencyName,
    currency: entry.currency,
    expectedAmount: Math.abs(
      entry.virtualCreditDelta < 0 ? entry.virtualCreditDelta : entry.physicalCashDelta
    ),
    observedAmount:
      entry.virtualCreditDelta < 0 ? observedVirtual : observedCash,
    discrepancyAmount: roundCurrency(
      Math.abs(
        entry.virtualCreditDelta < 0 ? entry.virtualCreditDelta : entry.physicalCashDelta
      ) - (entry.virtualCreditDelta < 0 ? observedVirtual : observedCash)
    ),
    linkedLedgerEntryId: entry.id,
    linkedTransactionId: entry.linkedTransactionId ?? null,
    title: `Conflit de synchronisation hors-ligne (${entry.reference})`,
    description: reason,
  });
}

/**
 * Simule ou applique la vérification serveur lors de la reconnexion d'une écriture locale.
 * Si le stock serveur confirmé est insuffisant pour absorber un débit (ex. dépense concurrente),
 * marque l'écriture et la transaction en `en_conflit` sans écraser silencieusement ni corrompre le solde.
 */
export async function reconcileOfflineLedgerPushWithServerStock(params: {
  entryId: string;
  serverStock: Pick<
    AgentFundStock,
    'virtualCreditConfirmed' | 'physicalCashConfirmed' | 'status'
  >;
}): Promise<{ status: 'confirmee_serveur' | 'en_conflit' | 'missing'; reason?: string }> {
  const entry = await db.financialLedger.get(params.entryId);
  if (!entry) return { status: 'missing' };

  const { serverStock } = params;
  if (serverStock.status !== 'active') {
    const reason = `Conflit de synchronisation : stock ${entry.currency} ${serverStock.status} sur le serveur.`;
    await markOfflineEntryAsConflict({
      entry,
      reason,
      observedVirtual: serverStock.virtualCreditConfirmed,
      observedCash: serverStock.physicalCashConfirmed,
    });
    return { status: 'en_conflit', reason };
  }

  const nextVirtual = roundCurrency(
    serverStock.virtualCreditConfirmed + entry.virtualCreditDelta
  );
  const nextCash = roundCurrency(
    serverStock.physicalCashConfirmed + entry.physicalCashDelta
  );

  if (entry.virtualCreditDelta < 0 && nextVirtual < -0.0001) {
    const reason = `Conflit de synchronisation : crédit virtuel serveur insuffisant (${serverStock.virtualCreditConfirmed} ${entry.currency}) pour absorber ${entry.virtualCreditDelta} ${entry.currency}.`;
    await markOfflineEntryAsConflict({
      entry,
      reason,
      observedVirtual: serverStock.virtualCreditConfirmed,
      observedCash: serverStock.physicalCashConfirmed,
    });
    return { status: 'en_conflit', reason };
  }

  if (entry.physicalCashDelta < 0 && nextCash < -0.0001) {
    const reason = `Conflit de synchronisation : cash physique serveur insuffisant (${serverStock.physicalCashConfirmed} ${entry.currency}) pour décaisser ${Math.abs(entry.physicalCashDelta)} ${entry.currency}.`;
    await markOfflineEntryAsConflict({
      entry,
      reason,
      observedVirtual: serverStock.virtualCreditConfirmed,
      observedCash: serverStock.physicalCashConfirmed,
    });
    return { status: 'en_conflit', reason };
  }

  const now = Date.now();
  await db.financialLedger.update(entry.id, {
    syncLifecycle: 'confirmee_serveur',
    syncStatus: 'synced',
    serverConfirmedAt: entry.serverConfirmedAt || now,
    updatedAt: now,
  });

  if (entry.linkedTransactionId) {
    const linkedTx = await db.financialTransactions.get(entry.linkedTransactionId);
    if (linkedTx) {
      await db.financialTransactions.update(linkedTx.id, {
        status: linkedTx.status === 'en_attente_synchro' ? 'validee' : linkedTx.status,
        syncLifecycle: 'confirmee_serveur',
        syncStatus: 'synced',
        serverConfirmedAt: linkedTx.serverConfirmedAt || now,
        updatedAt: now,
      });
    }
  }

  await reconcileAndPersistAgentStock({
    agentId: entry.agentId,
    agentName: entry.agentName,
    agencyId: entry.agencyId,
    agencyName: entry.agencyName,
    currency: entry.currency,
  });

  return { status: 'confirmee_serveur' };
}

async function syncSingleItem(item: SyncQueueItem): Promise<void> {
  const { entity, entityId, operation } = item;

  if (entity === 'billetage') {
    if (operation === 'delete') {
      const docRef = doc(firestore, 'billetages', entityId);
      await deleteDoc(docRef);
    } else {
      const billetage = await db.billetages.get(entityId);
      if (!billetage) {
        return;
      }
      const denominations = await db.billetageDenominations
        .where('billetageId')
        .equals(entityId)
        .toArray();

      const docRef = doc(firestore, 'billetages', entityId);
      await setDoc(
        docRef,
        {
          ...billetage,
          denominations,
          syncedAt: serverTimestamp(),
          syncStatus: 'synced',
        },
        { merge: true }
      );

      await db.billetages.update(entityId, {
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'operation') {
    if (operation === 'delete') {
      const docRef = doc(firestore, 'operations', entityId);
      await deleteDoc(docRef);
    } else {
      const op = await db.operations.get(entityId);
      if (!op) {
        return;
      }
      const docRef = doc(firestore, 'operations', entityId);
      await setDoc(
        docRef,
        sanitizeForFirestore({
          ...op,
          syncedAt: serverTimestamp(),
          syncStatus: 'synced',
        }),
        { merge: true }
      );

      await db.operations.update(entityId, {
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'bordereau') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, 'bordereaux', entityId));
    } else {
      const bordereau = await db.bordereaux.get(entityId);
      if (!bordereau) {
        return;
      }
      await setDoc(
        doc(firestore, 'bordereaux', entityId),
        sanitizeForFirestore({
          ...bordereau,
          syncedAt: serverTimestamp(),
          syncStatus: 'synced',
        }),
        { merge: true }
      );
      await db.bordereaux.update(entityId, {
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'operationAssignment') {
    if (operation === 'delete') {
      const docRef = doc(firestore, 'operationAssignments', entityId);
      await deleteDoc(docRef);
    } else {
      const assignment = await db.operationAssignments.get(entityId);
      if (!assignment) {
        return;
      }
      const docRef = doc(firestore, 'operationAssignments', entityId);
      await setDoc(
        docRef,
        {
          ...assignment,
          syncedAt: serverTimestamp(),
          syncStatus: 'synced',
        },
        { merge: true }
      );

      await db.operationAssignments.update(entityId, {
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'report') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, 'reports', entityId));
    } else {
      const report = await db.reports.get(entityId);
      if (!report) return;
      await setDoc(
        doc(firestore, 'reports', entityId),
        {
          ...report,
          syncedAt: serverTimestamp(),
          syncStatus: 'synced',
        },
        { merge: true }
      );
      await db.reports.update(entityId, {
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'chatMessage') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, 'messages', entityId));
    } else {
      const msg = await db.chatMessages.get(entityId);
      if (!msg) return;
      const cleanRemoteData = {
        id: msg.id,
        channelType: msg.channelType,
        channelId: msg.channelId,
        channelName: msg.channelName || '',
        agencyId: msg.agencyId || null,
        senderId: msg.senderId,
        senderName: msg.senderName,
        senderRole: msg.senderRole,
        recipientId: msg.recipientId || null,
        recipientName: msg.recipientName || null,
        serviceTag: msg.serviceTag || null,
        groupName: msg.groupName || null,
        groupParticipantIds: msg.groupParticipantIds || [],
        groupParticipantNames: msg.groupParticipantNames || [],
        replyToMessageId: msg.replyToMessageId || null,
        replyToSenderName: msg.replyToSenderName || null,
        replyToExcerpt: msg.replyToExcerpt || null,
        forwardedFromSenderName: msg.forwardedFromSenderName || null,
        reactions: msg.reactions || {},
        comments: msg.comments || [],
        content: msg.content || '',
        attachmentType: msg.attachmentType || 'none',
        attachmentName: msg.attachmentName || null,
        attachmentDataUrl:
          msg.attachmentDataUrl && msg.attachmentDataUrl.length < 800000
            ? msg.attachmentDataUrl
            : null,
        readBy: msg.readBy || [msg.senderId],
        syncStatus: 'synced',
        createdAt: msg.createdAt,
        updatedAt: msg.updatedAt || Date.now(),
        syncedAt: serverTimestamp(),
      };
      await setDoc(doc(firestore, 'messages', entityId), cleanRemoteData, { merge: true });
      await db.chatMessages.update(entityId, {
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'broadcast') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, 'notifications', entityId));
    } else {
      const bc = await db.broadcasts.get(entityId);
      if (!bc) return;
      await setDoc(
        doc(firestore, 'notifications', entityId),
        {
          ...bc,
          syncedAt: serverTimestamp(),
          syncStatus: 'synced',
        },
        { merge: true }
      );
      await db.broadcasts.update(entityId, {
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'debt') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, 'debts', entityId));
    } else {
      const debt = await db.debts.get(entityId);
      if (!debt) return;
      await setDoc(
        doc(firestore, 'debts', entityId),
        {
          ...debt,
          syncedAt: serverTimestamp(),
          syncStatus: 'synced',
        },
        { merge: true }
      );
      await db.debts.update(entityId, {
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'interAgencyTransfer') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, 'interAgencyTransfers', entityId));
    } else {
      const trf = await db.interAgencyTransfers.get(entityId);
      if (!trf) return;
      const sanitizedPayload = sanitizeForFirestore({
        ...trf,
        syncError: null,
        syncStatus: 'synced',
      });
      await setDoc(
        doc(firestore, 'interAgencyTransfers', entityId),
        {
          ...sanitizedPayload,
          syncedAt: serverTimestamp(),
          syncStatus: 'synced',
        },
        { merge: true }
      );
      await db.interAgencyTransfers.update(entityId, {
        syncError: null,
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'salary') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, 'salaries', entityId));
    } else {
      const sal = await db.salaries.get(entityId);
      if (!sal) return;
      await setDoc(
        doc(firestore, 'salaries', entityId),
        {
          ...sal,
          syncedAt: serverTimestamp(),
          syncStatus: 'synced',
        },
        { merge: true }
      );
      await db.salaries.update(entityId, {
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'salaryClaim') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, 'salaryClaims', entityId));
    } else {
      const clm = await db.salaryClaims.get(entityId);
      if (!clm) return;
      await setDoc(
        doc(firestore, 'salaryClaims', entityId),
        {
          ...clm,
          syncedAt: serverTimestamp(),
          syncStatus: 'synced',
        },
        { merge: true }
      );
      await db.salaryClaims.update(entityId, {
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'salaryAdvance') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, 'salaryAdvances', entityId));
    } else {
      const adv = await db.salaryAdvances.get(entityId);
      if (!adv) return;
      await setDoc(
        doc(firestore, 'salaryAdvances', entityId),
        {
          ...adv,
          syncedAt: serverTimestamp(),
          syncStatus: 'synced',
        },
        { merge: true }
      );
      await db.salaryAdvances.update(entityId, {
        syncStatus: 'synced',
        updatedAt: Date.now(),
      });
    }
  } else if (entity === 'clientOrder') {
    if (operation === 'delete') {
      // Traçabilité immuable : la suppression distante des commandes/réclamations est interdite
      return;
    }
    const order = await db.clientOrders.get(entityId);
    if (!order) return;
    const sanitizedOrder = Object.fromEntries(
      Object.entries(order).filter(([, value]) => value !== undefined),
    );
    await setDoc(
      doc(firestore, 'clientOrders', entityId),
      {
        ...sanitizedOrder,
        syncedAt: serverTimestamp(),
        syncStatus: 'synced',
      },
      { merge: true }
    );
    await db.clientOrders.update(entityId, {
      syncStatus: 'synced',
      updatedAt: Date.now(),
    });
  } else if (entity === 'financialLedger') {
    if (operation === 'delete') return;
    const entry = await db.financialLedger.get(entityId);
    if (!entry) return;
    if (entry.syncLifecycle === 'en_conflit' || entry.syncStatus === 'conflict') {
      return;
    }

    const ledgerRef = doc(firestore, 'financialLedger', entityId);
    const stockId = buildStockId(entry.agentId, entry.currency);
    const stockRef = doc(firestore, 'agentFundStocks', stockId);
    const now = Date.now();

    let serverConflictDetected: {
      reason: string;
      observedVirtual: number;
      observedCash: number;
    } | null = null;

    await runTransaction(firestore, async (rtx) => {
      const existingRemoteLedger = await rtx.get(ledgerRef);
      if (existingRemoteLedger.exists()) {
        // Idempotent : déjà confirmé sur le serveur
        return;
      }

      const remoteStockSnap = await rtx.get(stockRef);
      const localStock = await db.agentFundStocks.get(stockId);
      const baseStock: AgentFundStock | null = remoteStockSnap.exists()
        ? (remoteStockSnap.data() as AgentFundStock)
        : localStock || null;

      if (baseStock) {
        const nextVirtual = roundCurrency(
          baseStock.virtualCreditConfirmed + entry.virtualCreditDelta
        );
        const nextCash = roundCurrency(
          baseStock.physicalCashConfirmed + entry.physicalCashDelta
        );

        if (entry.virtualCreditDelta < 0 && nextVirtual < -0.0001) {
          serverConflictDetected = {
            reason: `Conflit de synchronisation : crédit virtuel serveur insuffisant (${baseStock.virtualCreditConfirmed} ${entry.currency}) pour absorber ${entry.virtualCreditDelta} ${entry.currency}.`,
            observedVirtual: baseStock.virtualCreditConfirmed,
            observedCash: baseStock.physicalCashConfirmed,
          };
          return;
        }
        if (entry.physicalCashDelta < 0 && nextCash < -0.0001) {
          serverConflictDetected = {
            reason: `Conflit de synchronisation : cash physique serveur insuffisant (${baseStock.physicalCashConfirmed} ${entry.currency}) pour décaisser ${Math.abs(entry.physicalCashDelta)} ${entry.currency}.`,
            observedVirtual: baseStock.virtualCreditConfirmed,
            observedCash: baseStock.physicalCashConfirmed,
          };
          return;
        }
      }

      const confirmedEntry: FinancialLedgerEntry = {
        ...entry,
        syncLifecycle: 'confirmee_serveur',
        syncStatus: 'synced',
        serverConfirmedAt: entry.serverConfirmedAt || now,
        updatedAt: now,
      };
      rtx.set(ledgerRef, {
        ...sanitizeForFirestore(confirmedEntry),
        syncedAt: serverTimestamp(),
      });

      if (baseStock) {
        const nextStock = recalculateAgentStockFromLedger({
          agentId: entry.agentId,
          agentName: entry.agentName,
          agencyId: entry.agencyId,
          agencyName: entry.agencyName,
          currency: entry.currency,
          entries: [
            ...(await db.financialLedger
              .where('agentId')
              .equals(entry.agentId)
              .filter((e) => e.currency === entry.currency && e.id !== entry.id)
              .toArray()),
            confirmedEntry,
          ],
          existingStock: baseStock,
        });
        rtx.set(stockRef, sanitizeForFirestore(nextStock), { merge: true });
      }
    });

    if (serverConflictDetected) {
      const conflictInfo = serverConflictDetected as {
        reason: string;
        observedVirtual: number;
        observedCash: number;
      };
      await markOfflineEntryAsConflict({
        entry,
        reason: conflictInfo.reason,
        observedVirtual: conflictInfo.observedVirtual,
        observedCash: conflictInfo.observedCash,
      });
      return;
    }

    await db.financialLedger.update(entityId, {
      syncLifecycle: 'confirmee_serveur',
      syncStatus: 'synced',
      serverConfirmedAt: entry.serverConfirmedAt || now,
      updatedAt: now,
    });
    await reconcileAndPersistAgentStock({
      agentId: entry.agentId,
      agentName: entry.agentName,
      agencyId: entry.agencyId,
      agencyName: entry.agencyName,
      currency: entry.currency,
    });
  } else if (entity === 'agentFundStock') {
    if (operation === 'delete') return;
    const stock = await db.agentFundStocks.get(entityId);
    if (!stock) return;
    if (stock.syncStatus === 'conflict') return;
    await setDoc(
      doc(firestore, 'agentFundStocks', entityId),
      sanitizeForFirestore({
        ...stock,
        syncStatus: 'synced',
        lastSyncedAt: Date.now(),
        syncedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.agentFundStocks.update(entityId, {
      syncStatus: 'synced',
      lastSyncedAt: Date.now(),
      updatedAt: Date.now(),
    });
  } else if (entity === 'financialTransaction') {
    if (operation === 'delete') return;
    const tx = await db.financialTransactions.get(entityId);
    if (!tx) return;
    if (tx.status === 'en_conflit' || tx.syncLifecycle === 'en_conflit') return;
    await setDoc(
      doc(firestore, 'financialTransactions', entityId),
      sanitizeForFirestore({
        ...tx,
        status: tx.status === 'en_attente_synchro' ? 'validee' : tx.status,
        syncLifecycle: 'confirmee_serveur',
        syncStatus: 'synced',
        serverConfirmedAt: tx.serverConfirmedAt || Date.now(),
        syncedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.financialTransactions.update(entityId, {
      status: tx.status === 'en_attente_synchro' ? 'validee' : tx.status,
      syncLifecycle: 'confirmee_serveur',
      syncStatus: 'synced',
      serverConfirmedAt: tx.serverConfirmedAt || Date.now(),
      updatedAt: Date.now(),
    });
  } else if (entity === 'replenishmentRequest') {
    if (operation === 'delete') return;
    const req = await db.replenishmentRequests.get(entityId);
    if (!req) return;
    await setDoc(
      doc(firestore, 'replenishmentRequests', entityId),
      sanitizeForFirestore({
        ...req,
        syncStatus: 'synced',
        syncedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.replenishmentRequests.update(entityId, {
      syncStatus: 'synced',
      updatedAt: Date.now(),
    });
  } else if (entity === 'cashHandover') {
    if (operation === 'delete') return;
    const handover = await db.cashHandovers.get(entityId);
    if (!handover) return;
    await setDoc(
      doc(firestore, 'cashHandovers', entityId),
      sanitizeForFirestore({
        ...handover,
        syncStatus: 'synced',
        syncedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.cashHandovers.update(entityId, {
      syncStatus: 'synced',
      updatedAt: Date.now(),
    });
  } else if (entity === 'reconciliationRecord') {
    if (operation === 'delete') return;
    const rec = await db.reconciliationRecords.get(entityId);
    if (!rec) return;
    await setDoc(
      doc(firestore, 'reconciliationRecords', entityId),
      sanitizeForFirestore({
        ...rec,
        syncStatus: 'synced',
        syncedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.reconciliationRecords.update(entityId, {
      syncStatus: 'synced',
      updatedAt: Date.now(),
    });
  } else if (entity === 'financialAnomaly') {
    if (operation === 'delete') return;
    const ano = await db.financialAnomalies.get(entityId);
    if (!ano) return;
    await setDoc(
      doc(firestore, 'financialAnomalies', entityId),
      sanitizeForFirestore({
        ...ano,
        syncStatus: 'synced',
        syncedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.financialAnomalies.update(entityId, {
      syncStatus: 'synced',
      updatedAt: Date.now(),
    });
  } else if (entity === 'physicalInventory') {
    if (operation === 'delete') return;
    const inv = await db.physicalInventories.get(entityId);
    if (!inv) return;
    await setDoc(
      doc(firestore, 'physicalInventories', entityId),
      sanitizeForFirestore({
        ...inv,
        syncStatus: 'synced',
        syncedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.physicalInventories.update(entityId, {
      syncStatus: 'synced',
      updatedAt: Date.now(),
    });
  } else if (entity === 'financialDelegation') {
    if (operation === 'delete') return;
    const del = await db.financialDelegations.get(entityId);
    if (!del) return;
    await setDoc(
      doc(firestore, 'financialDelegations', entityId),
      sanitizeForFirestore({
        ...del,
        syncedAt: serverTimestamp(),
      }),
      { merge: true }
    );
  } else if (entity === 'user') {
    if (operation === 'delete') return;
    const localUser = await db.users.get(entityId);
    if (!localUser) return;
    const payload = sanitizeUserUpdatePayload(localUser);
    await setDoc(
      doc(firestore, 'users', entityId),
      sanitizeForFirestore({
        ...payload,
        updatedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.users.update(entityId, {
      syncStatus: 'synced',
      lastSyncedAt: Date.now(),
    });
    await mirrorDexieUsersToLocalStorage().catch(() => {});
  } else if (entity === 'agency') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, AGENCIES_COLLECTION, entityId));
      await db.agencies.delete(entityId);
      await mirrorDexieAgenciesToLocalStorage().catch(() => {});
      return;
    }
    const localAgency = await db.agencies.get(entityId);
    if (!localAgency) return;
    const payload = sanitizeAgencyWritePayload(localAgency);
    await setDoc(
      doc(firestore, AGENCIES_COLLECTION, entityId),
      sanitizeForFirestore({
        id: entityId,
        ...payload,
        ...(operation === 'create' ? { createdAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.agencies.update(entityId, {
      syncStatus: 'synced',
      lastSyncedAt: Date.now(),
    });
    await mirrorDexieAgenciesToLocalStorage().catch(() => {});
  } else if (entity === 'cashSession') {
    if (operation === 'delete') return;
    const session = await db.cashSessions.get(entityId);
    if (!session) return;
    await setDoc(
      doc(firestore, 'cashSessions', entityId),
      sanitizeForFirestore({
        ...session,
        syncStatus: 'synced',
        syncedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.cashSessions.update(entityId, {
      syncStatus: 'synced',
      updatedAt: Date.now(),
    });
  } else if (entity === 'auditLog') {
    if (operation === 'delete') return;
    const log = await db.auditLogs.get(entityId);
    if (!log) return;
    await setDoc(
      doc(firestore, 'auditLogs', entityId),
      sanitizeForFirestore({
        ...log,
        createdAtClient: log.timestamp,
        timestamp: serverTimestamp(),
        syncStatus: 'synced',
      }),
      { merge: true }
    );
    await db.auditLogs.update(entityId, {
      syncStatus: 'synced',
    });
  } else if (entity === 'exchangeRate') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, 'exchangeRates', entityId));
      return;
    }
    const rate = await db.exchangeRates.get(entityId);
    if (!rate) return;
    await setDoc(
      doc(firestore, 'exchangeRates', entityId),
      sanitizeForFirestore({
        ...rate,
        syncStatus: 'synced',
        syncedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.exchangeRates.update(entityId, {
      syncStatus: 'synced',
    });
  } else if (entity === 'exchangePolicy') {
    if (operation === 'delete') {
      await deleteDoc(doc(firestore, 'exchangePolicies', entityId));
      return;
    }
    const policy = await db.exchangePolicies.get(entityId);
    if (!policy) return;
    await setDoc(
      doc(firestore, 'exchangePolicies', entityId),
      sanitizeForFirestore({
        ...policy,
        syncStatus: 'synced',
        syncedAt: serverTimestamp(),
      }),
      { merge: true }
    );
    await db.exchangePolicies.update(entityId, {
      syncStatus: 'synced',
    });
  }
}

export async function processSyncQueue(options?: { force?: boolean }): Promise<{
  processed: number;
  errors: number;
}> {
  if (isSyncing) {
    return { processed: 0, errors: 0 };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    notifyTransferQueueChanged({ isOnline: false, isSyncing: false });
    return { processed: 0, errors: 0 };
  }

  if (!isFirebaseConfigured) {
    return { processed: 0, errors: 0 };
  }

  const force = Boolean(options?.force);
  isSyncing = true;
  let processed = 0;
  let errors = 0;
  let lastTransferError: string | null = null;
  let touchedTransfer = false;

  notifyTransferQueueChanged({ isSyncing: true, isOnline: true });

  try {
    const now = Date.now();

    // 1. Récupération des éléments bloqués en 'processing' (coupure inattendue, rechargement)
    const stuckItems = await db.syncQueue
      .where('status')
      .equals('processing')
      .toArray();

    for (const stuck of stuckItems) {
      if (stuck.id) {
        await db.syncQueue.update(stuck.id, {
          status: 'pending',
          lastError: stuck.lastError || 'Reprise après interruption inattendue',
          updatedAt: now,
        });
      }
    }

    // 2. Extraction des éléments éligibles
    const pendingItems = await db.syncQueue
      .where('status')
      .anyOf('pending', 'failed')
      .toArray();

    // 3. Déduplication idempotente : si plusieurs actions concernent le même document, exécuter la plus récente
    const queueMap = new Map<string, SyncQueueItem>();
    for (const item of pendingItems) {
      if (!item.id) continue;
      const maxAttemptsForItem =
        item.entity === 'interAgencyTransfer' ? TRANSFER_MAX_RETRY_ATTEMPTS : MAX_ATTEMPTS;

      if (item.status === 'failed' && item.errorKind === 'permanent') {
        continue;
      }
      if (item.attempts >= maxAttemptsForItem && item.status === 'failed' && !force) {
        continue;
      }
      // Respecter le délai de backoff sur connexion instable sauf déclenchement manuel/reconnexion
      if (
        !force &&
        item.status === 'pending' &&
        typeof item.nextRetryAt === 'number' &&
        item.nextRetryAt > now
      ) {
        continue;
      }

      const key = `${item.entity}:${item.entityId}`;
      const existing = queueMap.get(key);
      if (!existing || (item.id && existing.id && item.id > existing.id)) {
        if (existing && existing.id) {
          await db.syncQueue.update(existing.id, {
            status: 'completed',
            updatedAt: now,
            lastError: 'Consolidé dans une opération ultérieure',
          });
        }
        queueMap.set(key, item);
      } else {
        await db.syncQueue.update(item.id, {
          status: 'completed',
          updatedAt: now,
          lastError: 'Consolidé dans une opération ultérieure',
        });
      }
    }

    // Prioriser les transferts inter-agences pour profiter rapidement des fenêtres réseau
    const itemsToProcess = Array.from(queueMap.values()).sort((a, b) => {
      const aPri = a.entity === 'interAgencyTransfer' ? 0 : 1;
      const bPri = b.entity === 'interAgencyTransfer' ? 0 : 1;
      if (aPri !== bPri) return aPri - bPri;
      return (a.createdAt || 0) - (b.createdAt || 0);
    });

    for (const item of itemsToProcess) {
      if (!item.id) continue;
      const isTransfer = item.entity === 'interAgencyTransfer';
      if (isTransfer) {
        touchedTransfer = true;
      }

      const attemptAt = Date.now();
      await db.syncQueue.update(item.id, {
        status: 'processing',
        lastAttemptAt: attemptAt,
        updatedAt: attemptAt,
      });
      if (isTransfer) {
        notifyTransferQueueChanged({ isSyncing: true });
      }

      try {
        await syncSingleItem(item);
        await db.syncQueue.update(item.id, {
          status: 'completed',
          lastError: null,
          errorKind: null,
          nextRetryAt: null,
          updatedAt: Date.now(),
        });
        processed++;
      } catch (err: unknown) {
        errors++;
        const transient = isTransientNetworkError(err);
        const maxAttemptsForItem = isTransfer ? TRANSFER_MAX_RETRY_ATTEMPTS : MAX_ATTEMPTS;
        const nextAttempts = (item.attempts || 0) + 1;
        const willFail = !transient || nextAttempts >= maxAttemptsForItem;
        const msg = err instanceof Error ? err.message : 'Erreur inconnue lors de la synchronisation';
        const nextRetryAt = willFail
          ? null
          : Date.now() + computeBackoffDelayMs(nextAttempts, { jitterRatio: 0.2 });

        await db.syncQueue.update(item.id, {
          status: willFail ? 'failed' : 'pending',
          attempts: nextAttempts,
          lastError: msg,
          errorKind: transient ? 'network' : 'permanent',
          lastAttemptAt: attemptAt,
          nextRetryAt,
          updatedAt: Date.now(),
        });

        if (isTransfer) {
          lastTransferError = msg;
          const localTrf = await db.interAgencyTransfers.get(item.entityId);
          if (localTrf) {
            await db.interAgencyTransfers.update(item.entityId, {
              syncStatus: willFail ? 'error' : 'pending',
              syncError: msg,
              updatedAt: localTrf.updatedAt,
            });
          }
        }
      }
    }
    // Pull distant régulé : évite les lectures Firestore répétées toutes les 10 s
    await pullRemoteDataToLocal({ force });
  } catch (globalErr) {
    console.warn('[Ets AMANI SyncWorker] Erreur traitement file :', globalErr);
    lastTransferError =
      globalErr instanceof Error ? globalErr.message : 'Erreur de synchronisation réseau';
  } finally {
    isSyncing = false;
    notifyTransferQueueChanged({
      isSyncing: false,
      ...(touchedTransfer || lastTransferError === null ? { lastSyncAt: Date.now() } : {}),
      lastSyncError: lastTransferError,
      isOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
    });
  }

  return { processed, errors };
}

export function startSyncWorker(): () => void {
  if (syncIntervalId) {
    return () => {
      if (syncIntervalId) {
        clearInterval(syncIntervalId);
        syncIntervalId = null;
      }
    };
  }

  void processSyncQueue();

  const handleOnline = () => {
    notifyTransferQueueChanged({ isOnline: true });
    void processSyncQueue({ force: true });
  };

  const handleOffline = () => {
    notifyTransferQueueChanged({ isOnline: false, isSyncing: false });
  };

  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      // Dès le retour sur l'onglet, pousser les écritures et rafraîchir si le cache a dépassé 60 s
      void processSyncQueue();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  syncIntervalId = setInterval(() => {
    void processSyncQueue();
  }, SYNC_QUOTA_CONFIG.PUSH_INTERVAL_MS);

  return () => {
    if (syncIntervalId) {
      clearInterval(syncIntervalId);
      syncIntervalId = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
}

export async function triggerSyncNow(options?: { force?: boolean }): Promise<{
  processed: number;
  errors: number;
}> {
  return processSyncQueue(options);
}
