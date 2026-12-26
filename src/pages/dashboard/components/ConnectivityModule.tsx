import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  collection,
  getDocs,
  limit,
  query,
} from 'firebase/firestore';
import { db as dexieDb, type SyncQueueItem } from '../../../lib/db';
import { db as firestoreDb } from '../../../lib/firebase';
import { recordAuditLog } from '../../../services/AuditService';
import { triggerSyncNow } from '../../../services/SyncWorker';
import { syncInternalNumbers } from '../../../services/InternalNumberSyncService';
import { processSmsSyncQueue } from '../../../services/SmsOperationService';
import {
  formatRetryCountdown,
  subscribeTransferQueue,
} from '../../../services/TransferQueueService';
import {
  getGlobalSyncQueueSnapshot,
  purgeCompletedQueueItems,
  retryFailedQueueItems,
  retryQueueItem,
  type GlobalSyncQueueSnapshot,
} from '../../../services/GlobalSyncQueueService';

type QueueStatusFilter = 'active' | 'failed' | 'pending' | 'completed' | 'all';

interface LocalDbStats {
  billetagesTotal: number;
  billetagesPending: number;
  operationsTotal: number;
  operationsPending: number;
  transfersTotal: number;
  transfersPending: number;
  transactionsTotal: number;
  transactionsPending: number;
  reportsTotal: number;
  reportsPending: number;
  ordersTotal: number;
  ordersPending: number;
  usersTotal: number;
  usersPending: number;
  agenciesTotal: number;
  agenciesPending: number;
  internalNumbersCount: number;
  smsOperationsCount: number;
}

interface ConnectivityModuleProps {
  onClose?: () => void;
}

const EMPTY_QUEUE: GlobalSyncQueueSnapshot = {
  pendingCount: 0,
  processingCount: 0,
  failedCount: 0,
  permanentFailedCount: 0,
  completedCount: 0,
  smsPendingCount: 0,
  smsFailedCount: 0,
  totalActive: 0,
  nextRetryAt: null,
  byEntity: [],
  items: [],
};

const OPERATION_LABELS: Record<SyncQueueItem['operation'], string> = {
  create: 'Création',
  update: 'Mise à jour',
  delete: 'Suppression',
};

export default function ConnectivityModule({ onClose }: ConnectivityModuleProps) {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [isTestingLatency, setIsTestingLatency] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [retryingItemId, setRetryingItemId] = useState<number | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const [queueSnapshot, setQueueSnapshot] = useState<GlobalSyncQueueSnapshot>(EMPTY_QUEUE);
  const [entityFilter, setEntityFilter] = useState<'all' | 'critical' | SyncQueueItem['entity']>('all');
  const [statusFilter, setStatusFilter] = useState<QueueStatusFilter>('active');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [dbStats, setDbStats] = useState<LocalDbStats>({
    billetagesTotal: 0,
    billetagesPending: 0,
    operationsTotal: 0,
    operationsPending: 0,
    transfersTotal: 0,
    transfersPending: 0,
    transactionsTotal: 0,
    transactionsPending: 0,
    reportsTotal: 0,
    reportsPending: 0,
    ordersTotal: 0,
    ordersPending: 0,
    usersTotal: 0,
    usersPending: 0,
    agenciesTotal: 0,
    agenciesPending: 0,
    internalNumbersCount: 0,
    smsOperationsCount: 0,
  });

  const loadStats = useCallback(async () => {
    try {
      const [
        billetagesTotal,
        billetagesPending,
        operationsTotal,
        operationsPending,
        transfersTotal,
        transfersPending,
        transactionsTotal,
        transactionsPending,
        reportsTotal,
        reportsPending,
        ordersTotal,
        ordersPending,
        usersTotal,
        usersPending,
        agenciesTotal,
        agenciesPending,
        internalNumbersCount,
        smsOperationsCount,
        snapshot,
      ] = await Promise.all([
        dexieDb.billetages.count().catch(() => 0),
        dexieDb.billetages.where('syncStatus').anyOf('local', 'pending', 'error').count().catch(() => 0),
        dexieDb.operations.count().catch(() => 0),
        dexieDb.operations.where('syncStatus').anyOf('pending', 'error').count().catch(() => 0),
        dexieDb.interAgencyTransfers.count().catch(() => 0),
        dexieDb.interAgencyTransfers.where('syncStatus').anyOf('local', 'pending', 'error').count().catch(() => 0),
        dexieDb.financialTransactions.count().catch(() => 0),
        dexieDb.financialTransactions.where('syncStatus').anyOf('pending', 'error', 'conflict').count().catch(() => 0),
        dexieDb.reports.count().catch(() => 0),
        dexieDb.reports.where('syncStatus').anyOf('local', 'pending', 'error').count().catch(() => 0),
        dexieDb.replenishmentRequests.count().catch(() => 0),
        dexieDb.replenishmentRequests.where('syncStatus').anyOf('pending', 'error', 'conflict').count().catch(() => 0),
        dexieDb.users.count().catch(() => 0),
        dexieDb.users.where('syncStatus').anyOf('local', 'pending', 'error').count().catch(() => 0),
        dexieDb.agencies.count().catch(() => 0),
        dexieDb.agencies.where('syncStatus').anyOf('local', 'pending', 'error').count().catch(() => 0),
        dexieDb.internalNumbers.count().catch(() => 0),
        dexieDb.smsOperations.count().catch(() => 0),
        getGlobalSyncQueueSnapshot(),
      ]);

      setDbStats({
        billetagesTotal,
        billetagesPending,
        operationsTotal,
        operationsPending,
        transfersTotal,
        transfersPending,
        transactionsTotal,
        transactionsPending,
        reportsTotal,
        reportsPending,
        ordersTotal,
        ordersPending,
        usersTotal,
        usersPending,
        agenciesTotal,
        agenciesPending,
        internalNumbersCount,
        smsOperationsCount,
      });
      setQueueSnapshot(snapshot);
    } catch (err) {
      console.warn('Erreur lecture statistiques Dexie locales:', err);
    }
  }, []);

  const testLatency = useCallback(async () => {
    if (!navigator.onLine) {
      setLatencyMs(null);
      return;
    }
    setIsTestingLatency(true);
    const start = performance.now();
    try {
      const testQuery = query(collection(firestoreDb, 'agencies'), limit(1));
      await getDocs(testQuery);
      const diff = Math.round(performance.now() - start);
      setLatencyMs(diff);
    } catch {
      try {
        await fetch(window.location.origin, { method: 'HEAD', cache: 'no-store' });
        const diff = Math.round(performance.now() - start);
        setLatencyMs(diff);
      } catch {
        setLatencyMs(null);
      }
    } finally {
      setIsTestingLatency(false);
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void testLatency();
      void loadStats();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setLatencyMs(null);
    };

    const unsubscribe = subscribeTransferQueue(() => {
      void loadStats();
    });

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    void loadStats();
    void testLatency();

    const interval = setInterval(() => {
      void loadStats();
    }, 15000);

    return () => {
      unsubscribe();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(interval);
    };
  }, [loadStats, testLatency]);

  useEffect(() => {
    if (!queueSnapshot.nextRetryAt) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [queueSnapshot.nextRetryAt]);

  const filteredItems = useMemo(() => {
    return queueSnapshot.items.filter((item) => {
      if (entityFilter === 'critical' && !item.isCritical) return false;
      if (entityFilter !== 'all' && entityFilter !== 'critical' && item.entity !== entityFilter) {
        return false;
      }
      if (statusFilter === 'active') return item.status !== 'completed';
      if (statusFilter === 'failed') return item.status === 'failed';
      if (statusFilter === 'pending') return item.status === 'pending' || item.status === 'processing';
      if (statusFilter === 'completed') return item.status === 'completed';
      return true;
    });
  }, [queueSnapshot.items, entityFilter, statusFilter]);

  const retryableFilteredCount = useMemo(
    () =>
      filteredItems.filter(
        (i) => i.status === 'failed' || (i.status === 'pending' && i.nextRetryAt && i.nextRetryAt > nowTick)
      ).length,
    [filteredItems, nowTick]
  );

  const handleTriggerSync = async () => {
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const syncResult = await triggerSyncNow({ force: true });
      const smsResult = await processSmsSyncQueue().catch(() => ({ processed: 0, failed: 0 }));
      await syncInternalNumbers().catch(() => {});
      await loadStats();
      await testLatency();
      const totalProcessed = syncResult.processed + smsResult.processed;
      const totalErrors = syncResult.errors + smsResult.failed;
      await recordAuditLog({
        action: 'Déclenchement manuel de la synchronisation',
        category: 'sync',
        severity: 'info',
        details: `Traitement des files d'attente Offline-First (${totalProcessed} synchronisés, ${totalErrors} erreurs).`,
        actorName: 'Administrateur Système',
        actorRole: 'administrateur_systeme',
      });
      setSyncFeedback(
        `Synchronisation terminée (${totalProcessed} élément(s) envoyé(s), ${totalErrors} erreur(s)).`
      );
      setTimeout(() => setSyncFeedback(null), 4000);
    } catch (err) {
      console.error('Erreur déclenchement sync:', err);
      setSyncFeedback('Erreur lors du déclenchement de la synchronisation.');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleRetryOne = async (queueItemId: number) => {
    setRetryingItemId(queueItemId);
    setSyncFeedback(null);
    try {
      await retryQueueItem(queueItemId, {
        triggerSync: () => triggerSyncNow({ force: true }),
      });
      await loadStats();
      setSyncFeedback('Nouvelle tentative lancée pour cet élément.');
      setTimeout(() => setSyncFeedback(null), 3000);
    } catch {
      setSyncFeedback('Impossible de relancer cet élément.');
    } finally {
      setRetryingItemId(null);
    }
  };

  const handleRetryFailedBulk = async () => {
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const scopeEntity =
        entityFilter !== 'all' && entityFilter !== 'critical' ? entityFilter : 'all';
      const count = await retryFailedQueueItems({
        entity: scopeEntity,
        includePermanent: true,
        triggerSync: () => triggerSyncNow({ force: true }),
      });
      await loadStats();
      setSyncFeedback(
        count > 0
          ? `${count} élément(s) remis en file de synchronisation.`
          : 'Aucun élément en échec à relancer.'
      );
      setTimeout(() => setSyncFeedback(null), 4000);
    } catch {
      setSyncFeedback('Impossible de relancer la file d’attente.');
    } finally {
      setIsSyncing(false);
    }
  };

  const handlePurgeCompleted = async () => {
    try {
      const deleted = await purgeCompletedQueueItems();
      await loadStats();
      setSyncFeedback(`${deleted} élément(s) terminé(s) purgé(s) de la mémoire locale.`);
      setTimeout(() => setSyncFeedback(null), 3000);
    } catch (err) {
      console.warn('Erreur purge:', err);
    }
  };

  const storageCards = [
    { label: 'Opérations agence', total: dbStats.operationsTotal, pending: dbStats.operationsPending },
    { label: 'Transferts', total: dbStats.transfersTotal, pending: dbStats.transfersPending },
    { label: 'Transactions', total: dbStats.transactionsTotal, pending: dbStats.transactionsPending },
    { label: 'Commandes DG', total: dbStats.ordersTotal, pending: dbStats.ordersPending },
    { label: 'Billetages caisse', total: dbStats.billetagesTotal, pending: dbStats.billetagesPending },
    { label: 'Rapports', total: dbStats.reportsTotal, pending: dbStats.reportsPending },
    { label: 'Utilisateurs', total: dbStats.usersTotal, pending: dbStats.usersPending },
    { label: 'Agences', total: dbStats.agenciesTotal, pending: dbStats.agenciesPending },
  ];

  const nextCountdown = formatRetryCountdown(queueSnapshot.nextRetryAt, nowTick);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${isOnline ? 'bg-emerald-600 text-white' : 'bg-amber-600 text-white'}`}>
              {isOnline ? <Wifi className="h-5 w-5" /> : <WifiOff className="h-5 w-5" />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900 dark:text-white">Disponibilité & Synchronisation</h1>
                <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  isOnline
                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                    : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                }`}>
                  {isOnline ? 'Connecté au serveur central' : 'Mode autonome hors-ligne'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Supervision et relance résiliente de toutes les entités critiques Offline-First.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {queueSnapshot.failedCount > 0 && (
              <button
                type="button"
                onClick={() => void handleRetryFailedBulk()}
                disabled={isSyncing || !isOnline}
                className="flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Relancer les échecs ({queueSnapshot.failedCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleTriggerSync()}
              disabled={isSyncing}
              className="flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 dark:hover:bg-emerald-500 disabled:opacity-50"
            >
              {isSyncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              Synchroniser
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                aria-label="Fermer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {syncFeedback && (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-slate-100 dark:bg-slate-800 p-2.5 text-xs text-slate-700 dark:text-slate-200">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <p>{syncFeedback}</p>
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">État Réseau</p>
            <div className="mt-1.5 flex items-center gap-2">
              <span className={`h-2.5 w-2.5 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <p className="text-base font-bold text-slate-900 dark:text-white">
                {isOnline ? 'Connectivité normale' : 'Connexion coupée'}
              </p>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {isOnline ? 'Liaison avec le serveur central opérationnelle.' : 'Enregistrement local autonome sécurisé.'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3.5">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">Latence Serveur</p>
              <button
                type="button"
                onClick={() => void testLatency()}
                disabled={isTestingLatency || !isOnline}
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
              >
                {isTestingLatency ? 'Test en cours...' : 'Tester'}
              </button>
            </div>
            <p className="mt-1.5 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
              {latencyMs !== null ? `${latencyMs} ms` : isOnline ? '—' : 'N/A'}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {dbStats.internalNumbersCount} numéro(s) interne(s) · {dbStats.smsOperationsCount} opération(s) SMS
            </p>
          </div>

          <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase">File de synchronisation</p>
            <p className="mt-1.5 text-xl font-bold tabular-nums text-slate-900 dark:text-white">
              {queueSnapshot.pendingCount + queueSnapshot.processingCount + queueSnapshot.smsPendingCount} en attente
            </p>
            <p className="mt-0.5 text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {queueSnapshot.failedCount + queueSnapshot.smsFailedCount} en échec
              {queueSnapshot.permanentFailedCount > 0 ? ` (${queueSnapshot.permanentFailedCount} perm.)` : ''}
              {nextCountdown ? ` · essai ${nextCountdown}` : ''}
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400">
              <Database className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Espaces de stockage locaux</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Volumétrie et état de synchronisation par entité</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadStats()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Rafraîchir
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {storageCards.map((card) => (
            <div key={card.label} className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">{card.label}</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-slate-900 dark:text-white">{card.total}</p>
              <p className={`mt-0.5 text-[11px] tabular-nums ${card.pending > 0 ? 'font-semibold text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                {card.pending > 0 ? `${card.pending} à synchroniser` : 'À jour'}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
        <div className="border-b border-slate-100 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-400">
                <HardDrive className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  File d’attente résiliente ({filteredItems.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Filtrage par entité critique, statut, type d’erreur et relance unitaire
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {retryableFilteredCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRetryFailedBulk()}
                  disabled={isSyncing || !isOnline}
                  className="flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-2.5 py-1.5 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Relancer ({retryableFilteredCount})
                </button>
              )}
              <button
                type="button"
                onClick={() => void handlePurgeCompleted()}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Trash2 className="h-3.5 w-3.5 text-slate-400" />
                Purger terminés ({queueSnapshot.completedCount})
              </button>
            </div>
          </div>

          {/* Filtres de statut */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'active', label: `Actifs (${queueSnapshot.totalActive})` },
                { id: 'failed', label: `Échecs (${queueSnapshot.failedCount})` },
                { id: 'pending', label: `En attente (${queueSnapshot.pendingCount + queueSnapshot.processingCount})` },
                { id: 'completed', label: `Terminés (${queueSnapshot.completedCount})` },
                { id: 'all', label: 'Tous' },
              ] as { id: QueueStatusFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                  statusFilter === tab.id
                    ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950'
                    : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Filtres dynamiques par entité */}
          {queueSnapshot.byEntity.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setEntityFilter('all')}
                className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                  entityFilter === 'all'
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                Toutes entités
              </button>
              <button
                type="button"
                onClick={() => setEntityFilter('critical')}
                className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                  entityFilter === 'critical'
                    ? 'bg-amber-600 text-white'
                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 hover:bg-amber-100'
                }`}
              >
                Critiques uniquement
              </button>
              {queueSnapshot.byEntity.map((b) => (
                <button
                  key={b.entity}
                  type="button"
                  onClick={() => setEntityFilter(b.entity)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                    entityFilter === b.entity
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : b.failedCount > 0
                        ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                  }`}
                >
                  {b.label} ({b.totalActive})
                </button>
              ))}
            </div>
          )}
        </div>

        {filteredItems.length === 0 ? (
          <div className="p-8 text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500" />
            <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
              {queueSnapshot.totalActive === 0 && statusFilter === 'active'
                ? 'Toutes les entités sont synchronisées'
                : 'Aucun élément pour ce filtre'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {queueSnapshot.totalActive === 0 && statusFilter === 'active'
                ? 'La file d’attente Offline-First est vide.'
                : 'Changez de statut ou d’entité pour inspecter les autres éléments.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredItems.map((item) => {
              const countdown = formatRetryCountdown(item.nextRetryAt, nowTick);
              return (
                <div
                  key={`${item.entity}-${item.entityId}-${item.queueItemId}`}
                  className="flex flex-col gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          item.status === 'completed'
                            ? 'bg-emerald-500'
                            : item.status === 'failed'
                              ? 'bg-rose-500'
                              : item.status === 'processing'
                                ? 'bg-blue-500'
                                : 'bg-amber-500'
                        }`}
                      />
                      <span className="font-bold text-slate-900 dark:text-white">
                        {item.entityLabel}
                      </span>
                      {item.isCritical && (
                        <span className="rounded bg-amber-100 dark:bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                          Critique
                        </span>
                      )}
                      <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                        {OPERATION_LABELS[item.operation]}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {item.entityId}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      <span>
                        Essai {item.attempts}/{item.maxAttempts}
                      </span>
                      {countdown && (
                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-semibold">
                          <Clock className="h-3 w-3" />
                          Prochain essai {countdown}
                        </span>
                      )}
                      {item.errorKind === 'permanent' && (
                        <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400 font-semibold">
                          <AlertTriangle className="h-3 w-3" />
                          Erreur permanente
                        </span>
                      )}
                      {item.errorKind === 'network' && item.status !== 'completed' && (
                        <span className="text-amber-700 dark:text-amber-400 font-semibold">
                          Instabilité réseau
                        </span>
                      )}
                    </div>

                    {item.lastError && (
                      <p className="text-[11px] text-rose-700 dark:text-rose-300 break-words">
                        {item.lastError}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {item.canRetry && (
                      <button
                        type="button"
                        disabled={retryingItemId === item.queueItemId || !isOnline}
                        onClick={() => void handleRetryOne(item.queueItemId)}
                        className="inline-flex items-center gap-1 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-2.5 py-1 text-[11px] font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 disabled:opacity-50"
                      >
                        <RotateCcw className={`h-3 w-3 ${retryingItemId === item.queueItemId ? 'animate-spin' : ''}`} />
                        Réessayer
                      </button>
                    )}
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        item.status === 'completed'
                          ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                          : item.status === 'failed'
                            ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                            : item.status === 'processing'
                              ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                              : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {item.status === 'completed'
                        ? 'Synchronisé'
                        : item.status === 'failed'
                          ? 'Échec'
                          : item.status === 'processing'
                            ? 'En cours'
                            : 'En attente'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
