import {
  ArrowLeftRight,
  Bell,
  BellRing,
  Briefcase,
  CheckCircle2,
  ClipboardList,
  Coins,
  Database,
  Eye,
  FileText,
  LayoutDashboard,
  RefreshCw,
  Scale,
  Search,
  Users,
  Wallet,
  WalletCards,
  Wifi,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import AppLayout from '../../components/layout/AppLayout';
import UserAvatar from '../../components/common/UserAvatar';
import ActorBadge from '../../components/common/ActorBadge';
import { formatCompactUserName } from '../../utils/userNameFormat';
import { OperationWorkflowStepper } from '../../components/common/InternalControlStepper';
import WorkspaceNavigationHeader from '../../components/dashboard/WorkspaceNavigationHeader';
import { evaluateOperationControlState } from '../../utils/internalControlVisuals';
import BilletageModule from './components/BilletageModule';
import AgentFundsModule from './components/AgentFundsModule';
import ChatModule from './components/ChatModule';
import ConnectivityModule from './components/ConnectivityModule';
import TreasuryTransfersDebtsModule from './components/TreasuryTransfersDebtsModule';
import SalaryModule from './components/SalaryModule';
import ReportsModule from './components/ReportsModule';
import OperationModule, { type OperationSectionId } from './components/OperationModule';
import TransactionsQuickViewModule from './components/TransactionsQuickViewModule';
import AgentCommandesHubModule from './components/AgentCommandesHubModule';
import { db } from '../../lib/db';
import { getAgency } from '../../services/AgencyService';
import { recordAuditLog } from '../../services/AuditService';
import { fetchScopedClientOrders } from '../../services/ClientOrderService';
import { hasOperationPermission } from '../../services/OperationPermissionService';
import { getOperationAssignments, updateOperationAssignment, updateOperationStatus } from '../../services/OperationService';
import { confirmFundsHandover, validateOrCloseServiceOperation } from '../../services/ServiceOperationWorkflowService';
import { triggerSyncNow } from '../../services/SyncWorker';
import {
  getTransferQueueSnapshot,
  subscribeTransferQueue,
} from '../../services/TransferQueueService';
import {
  getNotificationPermissionStatus,
  requestNotificationPermission,
  startAgentNotificationWatcher,
  startClientOrderNotificationWatcher,
  startFinancialNotificationWatcher,
  triggerTestUrgentNotification,
} from '../../services/LocalNotificationService';
import {
  getCachedOperations,
  getCachedOperationsSummary,
  syncOperationsToIndexedDBCache,
  formatRelativeCacheTime,
  getCacheMetadata,
  type CacheMetadata,
} from '../../services/LocalOperationsCacheService';
import type { Operation } from '../../types/operation';

type AgentView =
  | 'overview'
  | 'operations'
  | 'transactions'
  | 'commandes'
  | 'funds'
  | 'billetage'
  | 'salary'
  | 'transfers'
  | 'debts'
  | 'chat'
  | 'reports'
  | 'connectivity';

const AGENT_MODULE_SHORTCUTS: Array<{
  id: Exclude<AgentView, 'overview'>;
  label: string;
  icon: typeof Briefcase;
}> = [
  { id: 'operations', label: 'Opérations', icon: Briefcase },
  { id: 'transactions', label: 'Transactions', icon: ArrowLeftRight },
  { id: 'commandes', label: 'Commandes', icon: ClipboardList },
  { id: 'funds', label: 'Crédits & Fonds', icon: Wallet },
  { id: 'billetage', label: 'Billetage', icon: Coins },
  { id: 'reports', label: 'Rapports', icon: FileText },
  { id: 'salary', label: 'Mon Salaire', icon: WalletCards },
  { id: 'transfers', label: 'Transferts', icon: ArrowLeftRight },
  { id: 'debts', label: 'Dettes', icon: Scale },
  { id: 'chat', label: 'Messagerie', icon: Users },
  { id: 'connectivity', label: 'Synchro', icon: Wifi },
];

export default function AgentDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activeView, setActiveView] = useState<AgentView>('overview');
  const [operationInitialSection, setOperationInitialSection] = useState<
    OperationSectionId | undefined
  >(undefined);
  const [assignedOperations, setAssignedOperations] = useState<Operation[]>([]);
  const [loading, setLoading] = useState(false);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [agencyLabel, setAgencyLabel] = useState<string>('');
  const [pendingReportsBadge, setPendingReportsBadge] = useState<number>(0);
  const [pendingClientOrdersCount, setPendingClientOrdersCount] = useState<number>(0);
  const [pendingReplenishmentCount, setPendingReplenishmentCount] = useState<number>(0);
  const [pendingTransfersQueueCount, setPendingTransfersQueueCount] = useState<number>(0);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission>(
    getNotificationPermissionStatus()
  );
  const [toastAlert, setToastAlert] = useState<{
    title: string;
    message: string;
    isUrgent?: boolean;
    operationId?: string;
  } | null>(null);
  const [testNotificationLoading, setTestNotificationLoading] = useState(false);

  const [cacheMetadata, setCacheMetadata] = useState<CacheMetadata>(getCacheMetadata());
  const [cacheSummary, setCacheSummary] = useState<{
    total: number;
    pending: number;
    urgent: number;
    completed: number;
    lastSync: number | null;
    totalUsdAmount: number;
    totalCdfAmount: number;
  }>({
    total: 0,
    pending: 0,
    urgent: 0,
    completed: 0,
    lastSync: null,
    totalUsdAmount: 0,
    totalCdfAmount: 0,
  });
  const [cacheSyncLoading, setCacheSyncLoading] = useState(false);
  const [offlineFilter, setOfflineFilter] = useState<'all' | 'pending' | 'urgent' | 'termine'>('all');
  const [offlineSearchQuery, setOfflineSearchQuery] = useState('');
  const [selectedOperationDetail, setSelectedOperationDetail] = useState<Operation | null>(null);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

  const loadOperations = async () => {
    if (!user) return;
    setLoading(true);
    try {
      if (user.agencyId) {
        const ag = await getAgency(user.agencyId);
        if (ag?.name) setAgencyLabel(ag.name);
      }

      const cachedOps = await getCachedOperations({
        agentId: user.uid,
        agencyId: user.agencyId || undefined,
        status:
          offlineFilter === 'pending'
            ? 'cree'
            : offlineFilter === 'termine'
              ? 'termine'
              : undefined,
        priority: offlineFilter === 'urgent' ? 'urgent' : undefined,
        searchQuery: offlineSearchQuery,
      });

      setAssignedOperations(cachedOps);

      const summary = await getCachedOperationsSummary(user.uid);
      setCacheSummary(summary);
      setCacheMetadata(getCacheMetadata());

      const [allRep, scopedOrders, myReplenishments] = await Promise.all([
        db.reports.toArray(),
        fetchScopedClientOrders(user, false),
        db.replenishmentRequests.where('agentId').equals(user.uid).toArray(),
      ]);

      const myAlerts = allRep.filter(
        (r) => r.createdBy === user.uid && (r.status === 'retourne' || r.status === 'brouillon')
      );
      setPendingReportsBadge(myAlerts.length);

      const actionableOrders = scopedOrders.filter(
        (o) =>
          o.status === 'soumise' ||
          o.status === 'prise_en_charge' ||
          o.status === 'en_cours' ||
          o.status === 'en_attente_info'
      );
      setPendingClientOrdersCount(actionableOrders.length);

      const activeReplenishments = myReplenishments.filter(
        (r) => r.status === 'en_attente' || r.status === 'en_examen' || r.status === 'approuvee'
      );
      setPendingReplenishmentCount(activeReplenishments.length);

      const trfQueue = await getTransferQueueSnapshot({ agencyId: user.agencyId, isGlobal: false });
      setPendingTransfersQueueCount(trfQueue.totalUnsynced);
    } catch (err) {
      console.warn('Erreur chargement opérations en cache local :', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    const unsubQueue = subscribeTransferQueue(() => {
      if (!user) return;
      void getTransferQueueSnapshot({ agencyId: user.agencyId, isGlobal: false })
        .then((snap) => setPendingTransfersQueueCount(snap.totalUnsynced))
        .catch(() => undefined);
    });
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      unsubQueue();
    };
  }, [user?.uid, user?.agencyId]);

  useEffect(() => {
    void loadOperations();
  }, [user, offlineFilter, offlineSearchQuery]);

  useEffect(() => {
    if (!user?.uid) return;

    const stopWatcher = startAgentNotificationWatcher(user.uid, (newOp) => {
      setToastAlert({
        title: `Mission prioritaire : ${newOp.title}`,
        message: `${newOp.operationNumber} · Affectée à votre guichet (${newOp.agencyName || 'Agence'}).`,
        isUrgent:
          newOp.priority === 'maintenant' ||
          newOp.priority === 'tres_urgent' ||
          newOp.priority === 'urgent',
        operationId: newOp.id,
      });
      void loadOperations();
    });

    const stopOrderWatcher = startClientOrderNotificationWatcher(user, (evt) => {
      setToastAlert({
        title: evt.title,
        message: evt.body,
        isUrgent: evt.order.priority === 'urgente',
      });
      void loadOperations();
    });

    const stopFinanceWatcher = startFinancialNotificationWatcher(user, (evt) => {
      setToastAlert({
        title: evt.title,
        message: evt.body,
        isUrgent: evt.severity === 'critical' || evt.severity === 'warning',
      });
      void loadOperations();
    });

    return () => {
      stopWatcher();
      stopOrderWatcher();
      stopFinanceWatcher();
    };
  }, [user?.uid]);

  const handleEnableNotifications = async () => {
    const perm = await requestNotificationPermission();
    setNotificationPermission(perm);
    if (perm === 'granted') {
      setToastAlert({
        title: 'Notifications Push Activées',
        message: 'Vous recevrez désormais les alertes des opérations urgentes.',
        isUrgent: false,
      });
    } else {
      setToastAlert({
        title: 'Autorisation requise',
        message: 'Veuillez autoriser les notifications dans les paramètres de votre navigateur.',
        isUrgent: true,
      });
    }
  };

  const handleTestNotification = async () => {
    setTestNotificationLoading(true);
    try {
      const ok = await triggerTestUrgentNotification(user?.displayName);
      if (ok) {
        setNotificationPermission('granted');
        setToastAlert({
          title: 'Notification locale émise',
          message: 'Une notification push de test a été envoyée avec succès.',
          isUrgent: false,
        });
      }
    } finally {
      setTestNotificationLoading(false);
    }
  };

  const handleManualCacheSync = async () => {
    setCacheSyncLoading(true);
    try {
      const res = await syncOperationsToIndexedDBCache({
        agentId: user?.uid,
        agencyId: user?.agencyId || undefined,
      });
      await loadOperations();
      setToastAlert({
        title: 'Données locales synchronisées',
        message: `${res.syncedCount} opérations synchronisées et disponibles hors-ligne.`,
        isUrgent: false,
      });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Inconnue';
      setToastAlert({
        title: 'Erreur de synchronisation',
        message: `Synchronisation du cache interrompue : ${msg}`,
        isUrgent: true,
      });
    } finally {
      setCacheSyncLoading(false);
    }
  };

  const handleMarkComplete = async (opId: string) => {
    if (!user) return;
    setCompletingId(opId);
    try {
      const targetOp = await db.operations.get(opId);
      if (!targetOp) {
        throw new Error('Opération introuvable localement.');
      }

      const isFinancialServiceOp =
        Boolean(targetOp.serviceCategory) && targetOp.serviceCategory !== 'mission_interne';

      if (isFinancialServiceOp) {
        if (hasOperationPermission(user, 'op.supervise_validate')) {
          await validateOrCloseServiceOperation(opId, {}, user);
        } else if (
          hasOperationPermission(user, 'op.confirm_handover') &&
          !targetOp.fundsHandedOverConfirmed
        ) {
          await confirmFundsHandover(opId, {}, user);
        } else {
          throw new Error(
            'Clôture contrôlée requise : ouvrez le module Opérations pour finaliser les étapes de vérification ou solliciter un superviseur.'
          );
        }
      } else {
        const assignments = await getOperationAssignments(opId);
        const myAssignment = assignments.find((a) => a.agentId === user.uid);
        if (myAssignment && myAssignment.status !== 'terminee') {
          await updateOperationAssignment(myAssignment.id, 'terminee', 100);
        } else if (targetOp.createdBy === user.uid || hasOperationPermission(user, 'op.supervise_validate')) {
          await updateOperationStatus(opId, 'termine');
        } else {
          throw new Error("Vous n'êtes pas habilité à clôturer cet ordre de mission.");
        }

        await recordAuditLog({
          action: 'Clôture mission / affectation agent',
          category: 'operations',
          severity: 'info',
          details: `Mission ${targetOp.operationNumber} complétée par ${user.displayName}.`,
          actorName: user.displayName,
          actorRole: user.role,
          actorUid: user.uid,
          agencyId: targetOp.agencyId,
          agencyName: targetOp.agencyName,
        });
      }

      await loadOperations();
      void triggerSyncNow();
    } catch (err) {
      setToastAlert({
        title: 'Action contrôlée',
        message: err instanceof Error ? err.message : 'Impossible de valider cette opération.',
        isUrgent: true,
      });
    } finally {
      setCompletingId(null);
    }
  };

  const handleSelectView = (view: AgentView) => {
    setActiveView(view);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSidebarNavigate = (item: string) => {
    if (item === 'profile') {
      navigate('/profil');
      return;
    }
    if (item === 'reports') {
      handleSelectView('reports');
    } else if (
      item === 'funds' ||
      item === 'financial-supervision' ||
      item === 'financial_supervision'
    ) {
      handleSelectView('funds');
    } else if (item === 'commandes' || item === 'orders' || item === 'client-orders') {
      handleSelectView('commandes');
    } else if (item === 'billetage' || item === 'accounting' || item === 'treasury') {
      handleSelectView('billetage');
    } else if (item === 'salaries') {
      handleSelectView('salary');
    } else if (item === 'transfers') {
      handleSelectView('transfers');
    } else if (item === 'debts') {
      handleSelectView('debts');
    } else if (item === 'chat') {
      handleSelectView('chat');
    } else if (item === 'connectivity' || item === 'settings') {
      handleSelectView('connectivity');
    } else if (item === 'operations') {
      setOperationInitialSection(undefined);
      handleSelectView('operations');
    } else if (item === 'transactions') {
      handleSelectView('transactions');
    } else if (item === 'dashboard') {
      handleSelectView('overview');
    }
  };

  const sidebarActiveItem =
    activeView === 'overview'
      ? 'dashboard'
      : activeView === 'salary'
        ? 'salaries'
        : activeView;

  const pendingOps = assignedOperations.filter((o) => o.status !== 'termine');
  const pendingOpsCount = pendingOps.length;
  const urgentOpsCount = pendingOps.filter(
    (o) =>
      o.priority === 'maintenant' ||
      o.priority === 'tres_urgent' ||
      o.priority === 'urgent'
  ).length;

  return (
    <AppLayout
      title="Espace Agent — Ets AMANI"
      subtitle="Guichet, exécution des opérations & tenue de caisse locale"
      activeItem={sidebarActiveItem}
      onNavigate={handleSidebarNavigate}
      onNavigateToChat={() => handleSelectView('chat')}
    >
      <div className="space-y-3.5">
        {activeView !== 'overview' && (
          <WorkspaceNavigationHeader
            workspaceTitle="Espace Agent"
            category={agencyLabel || 'Guichet Local'}
            activeModuleTitle={
              activeView === 'operations'
                ? 'Module Opérations (Workflows & Bordereaux)'
                : activeView === 'transactions'
                  ? 'Transactions & Statistiques Opérationnelles'
                  : activeView === 'funds'
                    ? 'Crédits Virtuels, Caisse & Guichet'
                    : activeView === 'commandes'
                      ? 'Commandes de Ravitaillement (DG) & Clients'
                      : activeView === 'reports'
                        ? "Mes Rapports d'Activité"
                        : activeView === 'billetage'
                          ? 'Billetage & Sessions de Caisse'
                          : activeView === 'salary'
                            ? 'Mon Salaire'
                            : activeView === 'transfers'
                              ? 'Transferts Inter-Agences'
                              : activeView === 'debts'
                                ? 'Engagements & Dettes'
                                : activeView === 'connectivity'
                                  ? 'Disponibilité & Synchro'
                                  : 'Messagerie & Annonces'
            }
            backLabel="Missions"
            onBack={() => handleSelectView('overview')}
          />
        )}

        {activeView === 'operations' && (
          <OperationModule
            initialSection={operationInitialSection}
            onClose={() => handleSelectView('overview')}
          />
        )}
        {activeView === 'transactions' && (
          <TransactionsQuickViewModule
            onOpenOperations={(cat) => {
              setOperationInitialSection(
                cat && cat !== 'mission_interne' ? cat : 'historique',
              );
              handleSelectView('operations');
            }}
            onOpenCommandes={() => handleSelectView('commandes')}
            onClose={() => handleSelectView('overview')}
          />
        )}
        {activeView === 'funds' && (
          <AgentFundsModule onClose={() => handleSelectView('overview')} />
        )}
        {activeView === 'commandes' && (
          <AgentCommandesHubModule
            pendingClientOrdersCount={pendingClientOrdersCount}
            onOrdersUpdated={() => void loadOperations()}
            onClose={() => handleSelectView('overview')}
          />
        )}
        {activeView === 'reports' && (
          <ReportsModule
            onClose={() => handleSelectView('overview')}
            onOpenBilletage={() => handleSelectView('billetage')}
          />
        )}
        {activeView === 'billetage' && (
          <BilletageModule onClose={() => handleSelectView('overview')} />
        )}
        {activeView === 'salary' && (
          <SalaryModule mode="agent" onClose={() => handleSelectView('overview')} />
        )}
        {activeView === 'transfers' && (
          <TreasuryTransfersDebtsModule
            mode="transfers"
            onClose={() => handleSelectView('overview')}
          />
        )}
        {activeView === 'debts' && (
          <TreasuryTransfersDebtsModule
            mode="debts"
            onClose={() => handleSelectView('overview')}
          />
        )}
        {activeView === 'chat' && (
          <ChatModule onClose={() => handleSelectView('overview')} />
        )}
        {activeView === 'connectivity' && (
          <ConnectivityModule onClose={() => handleSelectView('overview')} />
        )}

        {activeView === 'overview' && (
          <div className="space-y-3.5">
            {/* Bandeau supérieur unique : Poste, Indicateur Caisse & Actions rapides */}
            <section className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 sm:px-4 sm:py-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="text-[10px] font-extrabold tracking-wider text-[#C58B39] uppercase">
                      POSTE OPÉRATIONNEL
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="truncate">{agencyLabel || user?.agencyId || 'Agence locale'}</span>
                  </div>
                  <div className="flex flex-nowrap items-center gap-2 min-w-0 max-w-full mt-0.5">
                    <UserAvatar user={user} size="xs" showStatus isOnline />
                    <h2
                      title={user?.displayName || 'Agent'}
                      className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight truncate whitespace-nowrap"
                    >
                      Bonjour, {formatCompactUserName(user?.displayName, 16, 'Agent')}
                    </h2>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleSelectView('transactions')}
                    className="inline-flex h-11 sm:h-8 items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-95 transition whitespace-nowrap shrink-0"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    <span>Transactions</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectView('commandes')}
                    className="inline-flex h-11 sm:h-8 items-center gap-1.5 rounded-lg border border-[#C58B39]/50 bg-amber-50/70 dark:bg-amber-950/40 px-3 text-xs font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition whitespace-nowrap shrink-0"
                  >
                    <ClipboardList className="h-3.5 w-3.5" />
                    <span>Commandes</span>
                    {pendingClientOrdersCount + pendingReplenishmentCount > 0 && (
                      <span className="rounded bg-amber-200/80 dark:bg-amber-900/80 px-1.5 py-0.5 text-[10px] font-black tabular-nums leading-none">
                        {pendingClientOrdersCount + pendingReplenishmentCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectView('operations')}
                    className="h-11 sm:h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 sm:px-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition whitespace-nowrap shrink-0"
                  >
                    Opérations
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectView('funds')}
                    className="h-11 sm:h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 sm:px-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition whitespace-nowrap shrink-0"
                  >
                    Fonds
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectView('billetage')}
                    className="h-11 sm:h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 sm:px-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition whitespace-nowrap shrink-0"
                  >
                    Billetage
                  </button>
                </div>
              </div>
            </section>

            {toastAlert && (
              <div
                role="alert"
                className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 text-xs ${
                  toastAlert.isUrgent
                    ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-950 dark:text-rose-200'
                    : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-200'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <BellRing className="h-4 w-4 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-bold">{toastAlert.title}</p>
                    <p className="opacity-90 mt-0.5">{toastAlert.message}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setToastAlert(null)}
                  className="rounded-lg p-1 hover:bg-black/5 dark:hover:bg-white/10"
                  title="Fermer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* 4 KPIs Guichet Compacts */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Missions affectées
                </span>
                <p className="mt-1 text-xl font-black tabular-nums text-slate-900 dark:text-white">
                  {pendingOpsCount}
                </p>
                <p className="text-[10px] text-amber-600 dark:text-amber-400">À exécuter</p>
              </div>

              <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Urgentes
                </span>
                <p className="mt-1 text-xl font-black tabular-nums text-rose-600 dark:text-rose-400">
                  {urgentOpsCount}
                </p>
                <p className="text-[10px] text-slate-400">Priorité immédiate</p>
              </div>

              <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Terminées
                </span>
                <p className="mt-1 text-xl font-black tabular-nums text-emerald-600 dark:text-emerald-400">
                  {cacheSummary.completed}
                </p>
                <p className="text-[10px] text-slate-400">Enregistrées</p>
              </div>

              <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Cache local
                </span>
                <p className="mt-1 text-xl font-black tabular-nums text-slate-900 dark:text-white">
                  {cacheSummary.total}
                </p>
                <p className="text-[10px] text-slate-400 truncate">
                  {cacheSummary.totalUsdAmount > 0
                    ? `${cacheSummary.totalUsdAmount.toLocaleString('fr-FR')} USD`
                    : isOnline
                      ? 'En ligne'
                      : 'Hors-ligne'}
                </p>
              </div>
            </div>

            {/* Barre unique compacte Synchro & Alertes Push */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Database className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  <span>
                    Synchro : {formatRelativeCacheTime(cacheMetadata.lastSyncTimestamp)}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Wifi
                    className={`h-3.5 w-3.5 ${
                      isOnline ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600'
                    }`}
                  />
                  <span>{isOnline ? 'Réseau actif' : 'Mode hors-ligne'}</span>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {notificationPermission !== 'granted' ? (
                  <button
                    type="button"
                    onClick={() => void handleEnableNotifications()}
                    className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs sm:text-[11px] font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100"
                  >
                    <Bell className="h-3.5 w-3.5" />
                    <span>Activer alertes</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={testNotificationLoading}
                    onClick={() => void handleTestNotification()}
                    className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs sm:text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100"
                  >
                    <Bell className="h-3.5 w-3.5" />
                    <span>{testNotificationLoading ? 'Test...' : 'Alertes actives'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleManualCacheSync()}
                  disabled={cacheSyncLoading}
                  className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-slate-800 px-3 py-2 sm:py-1.5 text-xs sm:text-[11px] font-bold text-white hover:opacity-90 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${cacheSyncLoading ? 'animate-spin' : ''}`} />
                  <span>{cacheSyncLoading ? 'Synchro...' : 'Synchroniser'}</span>
                </button>
              </div>
            </div>

            {/* Liste des Missions & Opérations */}
            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Missions & Opérations au Guichet
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Consultables et clôturables même hors-ligne
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadOperations()}
                  className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span>Actualiser</span>
                </button>
              </div>

              <div className="flex flex-col md:flex-row gap-2 items-stretch md:items-center justify-between">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={offlineSearchQuery}
                    onChange={(e) => setOfflineSearchQuery(e.target.value)}
                    placeholder="Rechercher (N° opération, client, agence, libellé)..."
                    className="h-11 sm:h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 pl-9 pr-10 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:bg-white dark:focus:bg-slate-800"
                  />
                  {offlineSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setOfflineSearchQuery('')}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded text-slate-400 hover:text-slate-700 dark:hover:text-white"
                      aria-label="Effacer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
                  <button
                    type="button"
                    onClick={() => setOfflineFilter('all')}
                    className={`min-h-[42px] sm:min-h-0 rounded-lg px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                      offlineFilter === 'all'
                        ? 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C]'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Toutes ({cacheSummary.total})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOfflineFilter('pending')}
                    className={`min-h-[42px] sm:min-h-0 rounded-lg px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                      offlineFilter === 'pending'
                        ? 'bg-amber-600 text-white'
                        : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    En attente ({cacheSummary.pending})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOfflineFilter('urgent')}
                    className={`min-h-[42px] sm:min-h-0 rounded-lg px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                      offlineFilter === 'urgent'
                        ? 'bg-rose-600 text-white'
                        : 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300'
                    }`}
                  >
                    Urgentes ({cacheSummary.urgent})
                  </button>
                  <button
                    type="button"
                    onClick={() => setOfflineFilter('termine')}
                    className={`min-h-[42px] sm:min-h-0 rounded-lg px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                      offlineFilter === 'termine'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    Terminées ({cacheSummary.completed})
                  </button>
                </div>
              </div>

              {assignedOperations.length === 0 ? (
                <div className="py-10 text-center text-slate-400">
                  <Briefcase className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600 mb-2" />
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Aucune opération trouvée
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {offlineSearchQuery
                      ? 'Aucun résultat ne correspond à votre recherche.'
                      : 'Aucune tâche en attente dans votre cache local.'}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {assignedOperations.map((op) => {
                    const isUrgent =
                      op.priority === 'maintenant' ||
                      op.priority === 'tres_urgent' ||
                      op.priority === 'urgent';
                    const isServiceOp =
                      Boolean(op.serviceCategory) && op.serviceCategory !== 'mission_interne';
                    const opEval = isServiceOp ? evaluateOperationControlState(op, user) : null;
                    const canSuperviseOp = hasOperationPermission(user, 'op.supervise_validate');
                    const canHandoverOp =
                      hasOperationPermission(user, 'op.confirm_handover') &&
                      !op.fundsHandedOverConfirmed;
                    const needsRouteToWorkflow =
                      isServiceOp &&
                      ((!canSuperviseOp && !canHandoverOp) ||
                        Boolean(opEval?.fourEyesBlockedForValidation));

                    return (
                      <div
                        key={op.id}
                        className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs"
                      >
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                              {op.operationNumber}
                            </span>
                            <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-bold uppercase text-slate-700 dark:text-slate-300 text-[10px]">
                              {op.type}
                            </span>
                            <span
                              className={`rounded px-2 py-0.5 font-semibold text-[10px] ${
                                op.status === 'termine' || op.workflowState === 'cloturee'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                                  : op.workflowState === 'en_litige'
                                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                              }`}
                            >
                              {op.status === 'termine' || op.workflowState === 'cloturee'
                                ? 'Terminé'
                                : op.workflowState === 'en_litige'
                                  ? 'En litige'
                                  : 'En attente'}
                            </span>
                            {isUrgent && (
                              <span className="rounded bg-rose-100 dark:bg-rose-950/70 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300 uppercase">
                                {op.priority === 'maintenant'
                                  ? 'Immédiat'
                                  : op.priority === 'tres_urgent'
                                    ? 'Très urgent'
                                    : 'Urgent'}
                              </span>
                            )}
                            {op.syncStatus === 'pending' && (
                              <span className="rounded bg-amber-100 dark:bg-amber-950/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                                Synchro en attente
                              </span>
                            )}
                          </div>

                          <p className="font-bold text-slate-900 dark:text-white truncate">
                            {op.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                            {op.amount !== undefined && (
                              <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                                {op.amount.toLocaleString('fr-FR')} {op.currency}
                              </span>
                            )}
                            <ActorBadge
                              uid={op.requestedByUid || op.createdBy}
                              name={op.requestedByName || op.createdByName}
                              prefixLabel="Par"
                              size="xxs"
                              maxNameLength={15}
                            />
                            {op.executedByName && (
                              <ActorBadge
                                uid={op.executedByUid}
                                name={op.executedByName}
                                prefixLabel="· Exéc. :"
                                size="xxs"
                                maxNameLength={14}
                              />
                            )}
                            {op.operatorName && <span>Opérateur : {op.operatorName}</span>}
                            {op.accountNumber && <span>Compte : {op.accountNumber}</span>}
                            <span>Agence : {op.agencyName || 'Locale'}</span>
                          </div>

                          {isServiceOp && (
                            <OperationWorkflowStepper operation={op} currentUser={user} compact />
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                          <button
                            type="button"
                            onClick={() => setSelectedOperationDetail(op)}
                            className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Détails</span>
                          </button>

                          {op.status !== 'termine' &&
                            (needsRouteToWorkflow ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setOperationInitialSection('historique');
                                  handleSelectView('operations');
                                }}
                                title={opEval?.fourEyesValidationReason || 'Ouvrir le suivi du dossier'}
                                className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100 whitespace-nowrap"
                              >
                                <span>
                                  {opEval?.fourEyesBlockedForValidation
                                    ? '4 yeux requis'
                                    : 'Suivre dossier'}
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={completingId === op.id}
                                onClick={() => void handleMarkComplete(op.id)}
                                className="min-h-[42px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3.5 py-2 sm:px-3 sm:py-1.5 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 text-[#C58B39] dark:text-[#0B192C]" />
                                <span>{completingId === op.id ? 'Clôture...' : 'Valider'}</span>
                              </button>
                            ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Accès rapide aux modules du poste (sans surcharger le haut d'écran) */}
            <section aria-label="Modules de votre poste" className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <LayoutDashboard className="h-3.5 w-3.5 text-[#C58B39]" />
                  <span>Modules de votre poste</span>
                </h3>
                <span className="text-[11px] text-slate-400">Accès direct</span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                {AGENT_MODULE_SHORTCUTS.map((mod) => {
                  const Icon = mod.icon;
                  const totalPendingCommandes = pendingClientOrdersCount + pendingReplenishmentCount;
                  const badge =
                    mod.id === 'commandes' && totalPendingCommandes > 0
                      ? totalPendingCommandes
                      : mod.id === 'reports' && pendingReportsBadge > 0
                        ? pendingReportsBadge
                        : mod.id === 'transfers' && pendingTransfersQueueCount > 0
                          ? pendingTransfersQueueCount
                          : undefined;
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => handleSelectView(mod.id)}
                      className="relative flex flex-col items-center justify-center gap-1.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-2.5 text-center hover:border-[#C58B39]/60 hover:bg-white dark:hover:bg-slate-800/60 transition min-h-[68px]"
                    >
                      {badge !== undefined && (
                        <span className="absolute top-1.5 right-1.5 rounded px-1.5 py-0.5 text-[9px] font-bold tabular-nums bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 leading-none">
                          {badge}
                        </span>
                      )}
                      <Icon className="h-4 w-4 text-slate-600 dark:text-slate-300 shrink-0" />
                      <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100 leading-tight line-clamp-1">
                        {mod.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Modal d'inspection détaillée */}
            {selectedOperationDetail && (
              <div
                role="dialog"
                aria-modal="true"
                className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-[2px]"
              >
                <div className="relative w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl text-slate-900 dark:text-slate-100 space-y-4">
                  <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                    <div>
                      <span className="font-mono font-bold text-xs bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded text-slate-800 dark:text-slate-200">
                        {selectedOperationDetail.operationNumber}
                      </span>
                      <h3 className="text-base font-bold mt-1.5">
                        {selectedOperationDetail.title}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedOperationDetail(null)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="space-y-3 text-xs">
                    {selectedOperationDetail.serviceCategory &&
                      selectedOperationDetail.serviceCategory !== 'mission_interne' && (
                        <OperationWorkflowStepper
                          operation={selectedOperationDetail}
                          currentUser={user}
                        />
                      )}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 p-2.5 border border-slate-100 dark:border-slate-800">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">
                          Type
                        </span>
                        <span className="font-bold uppercase">
                          {selectedOperationDetail.type}
                        </span>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 p-2.5 border border-slate-100 dark:border-slate-800">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">
                          Priorité
                        </span>
                        <span className="font-bold uppercase">
                          {selectedOperationDetail.priority}
                        </span>
                      </div>
                    </div>

                    {selectedOperationDetail.amount !== undefined && (
                      <div className="rounded-xl bg-emerald-50/80 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 p-3 text-emerald-900 dark:text-emerald-200">
                        <span className="text-[10px] uppercase font-bold block">
                          Montant opération
                        </span>
                        <span className="text-lg font-black tabular-nums">
                          {selectedOperationDetail.amount.toLocaleString('fr-FR')}{' '}
                          {selectedOperationDetail.currency}
                        </span>
                      </div>
                    )}

                    <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 p-3 border border-slate-100 dark:border-slate-800 space-y-2">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">
                          Description
                        </span>
                        <p className="mt-0.5 leading-relaxed">
                          {selectedOperationDetail.description || 'Aucune description détaillée.'}
                        </p>
                      </div>
                      {selectedOperationDetail.comments && (
                        <div>
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">
                            Commentaires
                          </span>
                          <p className="mt-0.5 italic">{selectedOperationDetail.comments}</p>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-slate-600 dark:text-slate-300">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">
                          Initiée / Demandée par
                        </span>
                        <ActorBadge
                          uid={selectedOperationDetail.requestedByUid || selectedOperationDetail.createdBy}
                          name={selectedOperationDetail.requestedByName || selectedOperationDetail.createdByName || 'Système'}
                          size="xs"
                          maxNameLength={20}
                          className="text-slate-900 dark:text-white"
                        />
                      </div>
                      {selectedOperationDetail.executedByName && (
                        <div>
                          <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">
                            Exécutée par
                          </span>
                          <ActorBadge
                            uid={selectedOperationDetail.executedByUid}
                            name={selectedOperationDetail.executedByName}
                            size="xs"
                            maxNameLength={20}
                            className="text-slate-900 dark:text-white"
                          />
                        </div>
                      )}
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">
                          Agence
                        </span>
                        <span className="font-semibold">
                          {selectedOperationDetail.agencyName || 'Locale'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">
                          Enregistré le
                        </span>
                        <span className="font-semibold tabular-nums">
                          {new Date(selectedOperationDetail.createdAt).toLocaleString('fr-FR')}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-slate-100 dark:border-slate-800 pt-3 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setSelectedOperationDetail(null)}
                      className="min-h-[42px] sm:min-h-0 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 sm:py-1.5 text-xs font-bold text-white dark:text-slate-900"
                    >
                      Fermer
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
