import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Banknote,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Grid2X2,
  ShieldCheck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import AppLayout from '../../components/layout/AppLayout';
import UserAvatar from '../../components/common/UserAvatar';
import { formatCompactUserName } from '../../utils/userNameFormat';
import DashboardModuleCard, {
  type DashboardBadgeTone,
} from '../../components/dashboard/DashboardModuleCard';
import DashboardModuleGrid from '../../components/dashboard/DashboardModuleGrid';
import WorkspaceNavigationHeader from '../../components/dashboard/WorkspaceNavigationHeader';
import DashboardToolbar, {
  type DashboardViewMode,
} from '../../components/dashboard/DashboardToolbar';
import {
  DG_MODULES,
  type DgModuleCategory,
  type DgModuleItem,
} from './components/DirectorGeneralModules';
import BilletageModule from './components/BilletageModule';
import InternalNumbersModule from './components/InternalNumbersModule';
import OperationModule from './components/OperationModule';
import ConnectivityModule from './components/ConnectivityModule';
import AgentManagementModule from './components/AgentManagementModule';
import RegistrationRequestsModule from './components/RegistrationRequestsModule';
import AuditModule from './components/AuditModule';
import AgenciesModule from './components/AgenciesModule';
import ReportsModule from './components/ReportsModule';
import ChatModule from './components/ChatModule';
import TreasuryTransfersDebtsModule from './components/TreasuryTransfersDebtsModule';
import SalaryModule from './components/SalaryModule';
import CommandesClientsModule from './components/CommandesClientsModule';
import ReplenishmentOrdersPanel from '../../components/dashboard/ReplenishmentOrdersPanel';
import FinancialSupervisionModule from './components/FinancialSupervisionModule';
import UserDatabaseModule from './components/UserDatabaseModule';
import { getDgFeatures } from '../../services/DgFeatureService';
import { getAgencies, type Agency } from '../../services/AgencyService';
import { getAllSystemUsers, type ManagedUser } from '../../services/SystemUserService';
import { db, type LocalInterAgencyTransfer, type LocalReport } from '../../lib/db';
import { computeConsolidatedAgencyLiquidity } from '../../services/CashSessionService';
import { startFinancialNotificationWatcher } from '../../services/LocalNotificationService';
import {
  subscribeToDirectorGeneralConfig,
  type DirectorGeneralConfig,
} from '../../services/DirectorGeneralService';
import type { DgFeatures } from '../../types/management';
import type { Operation } from '../../types/operation';

const MODULE_CATEGORY_LABELS: Record<DgModuleCategory, string> = {
  finance: 'Finance & Paie',
  operations: 'Opérations & Caisse',
  network: 'Réseau & Équipes',
  oversight: 'Audit & Conformité',
};

export default function DirecteurGeneralDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activeModuleId, setActiveModuleId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<DashboardViewMode>('grid');
  const [features, setFeatures] = useState<DgFeatures | undefined>(undefined);
  const [dgConfig, setDgConfig] = useState<DirectorGeneralConfig | null>(null);

  // Données institutionnelles réelles (4 niveaux)
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [operations, setOperations] = useState<Operation[]>([]);
  const [transfers, setTransfers] = useState<LocalInterAgencyTransfer[]>([]);
  const [reports, setReports] = useState<LocalReport[]>([]);
  const [totalBilletageUSD, setTotalBilletageUSD] = useState(0);
  const [totalBilletageCDF, setTotalBilletageCDF] = useState(0);
  const [virtualCreditUSD, setVirtualCreditUSD] = useState(0);
  const [virtualCreditCDF, setVirtualCreditCDF] = useState(0);
  const [openCashSessionsCount, setOpenCashSessionsCount] = useState(0);
  const [pendingCashValidationCount, setPendingCashValidationCount] = useState(0);
  const [openAnomaliesCount, setOpenAnomaliesCount] = useState(0);
  const [smsReconciliationRate, setSmsReconciliationRate] = useState<number | null>(null);
  const [pendingSalaryClaimsCount, setPendingSalaryClaimsCount] = useState(0);
  const [pendingClientOrdersCount, setPendingClientOrdersCount] = useState(0);
  const [pendingReplenishmentsCount, setPendingReplenishmentsCount] = useState(0);
  const [clientOrdersSubTab, setClientOrdersSubTab] = useState<'clients' | 'ravitaillements'>('clients');
  const [financialInitialTab, setFinancialInitialTab] = useState<'overview' | 'requests' | undefined>(undefined);

  const loadDashboardStats = async () => {
    try {
      const [
        agenciesList,
        usersList,
        opsList,
        liquidity,
        transfersList,
        reportsList,
        advancesList,
        claimsList,
        clientOrdersList,
        anomaliesList,
        smsList,
        replenishmentsList,
      ] = await Promise.all([
        getAgencies(),
        getAllSystemUsers(),
        db.operations.toArray(),
        computeConsolidatedAgencyLiquidity(),
        db.interAgencyTransfers.toArray(),
        db.reports.toArray(),
        db.salaryAdvances.toArray(),
        db.salaryClaims.toArray(),
        db.clientOrders.toArray(),
        db.financialAnomalies.toArray(),
        db.smsOperations.toArray(),
        db.replenishmentRequests.toArray(),
      ]);

      setAgencies(agenciesList);
      setUsers(usersList);
      setOperations(opsList);
      setTransfers(transfersList);
      setReports(reportsList);

      setTotalBilletageUSD(liquidity.physicalCashUSD);
      setTotalBilletageCDF(liquidity.physicalCashCDF);
      setVirtualCreditUSD(liquidity.virtualCreditUSD);
      setVirtualCreditCDF(liquidity.virtualCreditCDF);
      setOpenCashSessionsCount(liquidity.openSessionsCount);
      setPendingCashValidationCount(liquidity.pendingCloseSessionsCount);
      setOpenAnomaliesCount(anomaliesList.filter((a) => a.status !== 'cloturee').length);

      if (smsList.length > 0) {
        const matched = smsList.filter(
          (s) => s.reconciliationStatus === 'matched' || s.reconciliationStatus === 'validated' || s.status === 'matched' || s.status === 'validated'
        ).length;
        setSmsReconciliationRate(Math.round((matched / smsList.length) * 100));
      } else {
        setSmsReconciliationRate(null);
      }

      const pendingAdv = advancesList.filter(
        (a) => a.status === 'soumise' || a.status === 'en_examen'
      ).length;
      const pendingClm = claimsList.filter(
        (c) => c.status === 'reclamation_envoyee' || c.status === 'en_examen'
      ).length;
      setPendingSalaryClaimsCount(pendingAdv + pendingClm);

      const pendingClientOrders = clientOrdersList.filter(
        (o) =>
          o.status === 'soumise' ||
          o.status === 'prise_en_charge' ||
          o.status === 'en_cours' ||
          o.status === 'en_attente_info'
      ).length;
      setPendingClientOrdersCount(pendingClientOrders);

      const pendingReplenishments = replenishmentsList.filter(
        (r) => r.status === 'en_attente' || r.status === 'en_examen' || r.status === 'approuvee'
      ).length;
      setPendingReplenishmentsCount(pendingReplenishments);
    } catch (err) {
      console.warn('[Ets AMANI] Chargement statistiques DG :', err);
    }
  };

  useEffect(() => {
    getDgFeatures().then(setFeatures).catch(() => {});
    void loadDashboardStats();
    const statsInterval = setInterval(loadDashboardStats, 12000);
    const unsub = subscribeToDirectorGeneralConfig((cfg) => {
      setDgConfig(cfg);
    });
    const stopFinanceWatcher = startFinancialNotificationWatcher(user);
    return () => {
      clearInterval(statsInterval);
      unsub();
      stopFinanceWatcher();
    };
  }, [activeModuleId, user?.uid]);

  const isSuspended =
    user?.status === 'suspended' || dgConfig?.status === 'suspended';

  // Métriques calculées sur données réelles
  const metrics = useMemo(() => {
    const activeAgencies = agencies.filter((a) => a.status !== 'inactive');
    const activeAgents = users.filter((u) => u.role === 'agent' && u.status === 'active').length;
    const agencyAdmins = users.filter(
      (u) => u.role === 'administrateur_agence' && u.status === 'active'
    ).length;
    const clientsAndSubscribers = users.filter(
      (u) => u.role === 'client' || u.role === 'abonne'
    ).length;
    const pendingRegistrations = users.filter(
      (u) => !u.isApproved && u.status !== 'rejected'
    ).length;

    const activeOps = operations.filter(
      (o) =>
        o.status !== 'termine' &&
        o.status !== 'annule' &&
        o.status !== 'rejete' &&
        o.status !== 'archive'
    ).length;
    const completedOps = operations.filter(
      (o) => o.status === 'termine' || o.status === 'valide'
    ).length;

    const pendingTransfers = transfers.filter(
      (t) => t.status === 'en_attente_validation'
    ).length;
    const pendingReports = reports.filter(
      (r) => r.status === 'soumis' || r.status === 'en_examen'
    ).length;
    const returnedReports = reports.filter(
      (r) => r.status === 'retourne' || r.status === 'rejete'
    ).length;

    return {
      activeAgenciesCount: activeAgencies.length,
      activeAgents,
      agencyAdmins,
      clientsAndSubscribers,
      pendingRegistrations,
      totalOperations: operations.length,
      activeOps,
      completedOps,
      pendingTransfers,
      totalTransfers: transfers.length,
      pendingReports,
      returnedReports,
    };
  }, [agencies, users, operations, transfers, reports]);

  const last7DaysData = useMemo(() => {
    const days: Array<{ label: string; opsCount: number; transfersCount: number }> = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const startOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      const endOfDay = startOfDay + 86400000;

      const opsCount = operations.filter((op) => {
        const time = op.createdAt ? new Date(op.createdAt).getTime() : 0;
        return time >= startOfDay && time < endOfDay;
      }).length;

      const transfersCount = transfers.filter((tr) => {
        const time = tr.createdAt ? new Date(tr.createdAt).getTime() : 0;
        return time >= startOfDay && time < endOfDay;
      }).length;

      days.push({
        label: d.toLocaleDateString('fr-FR', { weekday: 'short' }),
        opsCount,
        transfersCount,
      });
    }
    return days;
  }, [operations, transfers]);

  const recentOperations = useMemo(() => {
    return [...operations].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 4);
  }, [operations]);

  const agencySummaries = useMemo(() => {
    return agencies.slice(0, 4).map((ag) => {
      const agOps = operations.filter((o) => o.agencyId === ag.id).length;
      const agTransfers = transfers
        .filter((t) => t.sourceAgencyId === ag.id || t.targetAgencyId === ag.id)
        .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
      return {
        id: ag.id,
        name: ag.name,
        city: ag.city || 'RDC',
        code: ag.code,
        agOps,
        agTransfers,
      };
    });
  }, [agencies, operations, transfers]);

  const availableModules = useMemo(() => {
    return DG_MODULES.filter((mod) =>
      mod.isAvailable ? mod.isAvailable(features) : true
    );
  }, [features]);

  const visibleModules = useMemo(() => {
    if (!search.trim()) return availableModules;
    const q = search.toLowerCase();
    return availableModules.filter(
      (mod) =>
        mod.title.toLowerCase().includes(q) ||
        mod.shortTitle.toLowerCase().includes(q) ||
        mod.description.toLowerCase().includes(q)
    );
  }, [availableModules, search]);

  const activeModuleMeta = useMemo(
    () => DG_MODULES.find((m) => m.id === activeModuleId) || null,
    [activeModuleId]
  );

  const handleOpenModule = (id: string) => {
    if (id === 'dg-config' || id === 'settings') {
      return;
    }
    if (id === 'profile') {
      navigate('/profil');
      return;
    }
    if (id !== 'financial-supervision') {
      setFinancialInitialTab(undefined);
    }
    setActiveModuleId(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSidebarNavigate = (item: string) => {
    if (item === 'profile') {
      navigate('/profil');
      return;
    }
    const map: Record<string, string | null> = {
      dashboard: null,
      overview: null,
      funds: 'financial-supervision',
      'financial-supervision': 'financial-supervision',
      financial_supervision: 'financial-supervision',
      operations: 'operations-management',
      transactions: 'operations-management',
      commandes: 'client-orders',
      orders: 'client-orders',
      'client-orders': 'client-orders',
      treasury: 'billetage',
      billetage: 'billetage',
      agencies: 'agencies',
      agency_admins: 'agency-admins-management',
      members: 'agents-management',
      users: 'users-database',
      'users-database': 'users-database',
      registrations: 'registration-requests',
      regulations: 'registration-requests',
      reports: 'reports-center',
      transfers: 'inter-agency-transfers',
      debts: 'debts-management',
      accounting: 'inter-agency-transfers',
      salaries: 'salaries-management',
      commissions: 'operations-management',
      chat: 'internal-chat',
      internal_directory: 'internal-numbers',
      connectivity: 'connectivity-sync',
      audit: 'audit-logs',
      alerts: 'audit-logs',
      incidents: 'audit-logs',
    };
    if (item in map) {
      setActiveModuleId(map[item]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const getModuleBadgeMeta = (
    mod: DgModuleItem
  ): { label: string; tone: DashboardBadgeTone } | undefined => {
    if (mod.id === 'audit-logs' && openAnomaliesCount > 0) {
      return { label: `${openAnomaliesCount}`, tone: 'danger' };
    }
    if (mod.id === 'registration-requests' && metrics.pendingRegistrations > 0) {
      return { label: `${metrics.pendingRegistrations}`, tone: 'warning' };
    }
    if (mod.id === 'inter-agency-transfers' && metrics.pendingTransfers > 0) {
      return { label: `${metrics.pendingTransfers}`, tone: 'warning' };
    }
    if (mod.id === 'billetage' && pendingCashValidationCount > 0) {
      return { label: `${pendingCashValidationCount}`, tone: 'warning' };
    }
    if (mod.id === 'reports-center') {
      const pendingRepTotal = metrics.pendingReports + metrics.returnedReports;
      if (pendingRepTotal > 0) {
        return { label: `${pendingRepTotal}`, tone: 'warning' };
      }
      return mod.badge ? { label: mod.badge, tone: 'neutral' } : undefined;
    }
    if (mod.id === 'salaries-management') {
      if (pendingSalaryClaimsCount > 0) {
        return { label: `${pendingSalaryClaimsCount}`, tone: 'warning' };
      }
      return mod.badge ? { label: mod.badge, tone: 'neutral' } : undefined;
    }
    if (mod.id === 'financial-supervision' && pendingReplenishmentsCount > 0) {
      return { label: `${pendingReplenishmentsCount}`, tone: 'warning' };
    }
    if (mod.id === 'client-orders') {
      const totalOrdersBadge = pendingClientOrdersCount + pendingReplenishmentsCount;
      if (totalOrdersBadge > 0) {
        return { label: `${totalOrdersBadge}`, tone: 'warning' };
      }
    }
    if (mod.id === 'operations-management' && metrics.activeOps > 0) {
      return { label: `${metrics.activeOps}`, tone: 'neutral' };
    }
    if (mod.id === 'users-database' && users.length > 0) {
      return { label: `${users.length}`, tone: 'neutral' };
    }
    if (mod.id === 'agencies' && agencies.length > 0) {
      return { label: `${agencies.length}`, tone: 'neutral' };
    }
    return mod.badge ? { label: mod.badge, tone: 'neutral' } : undefined;
  };

  const renderModuleItems = (items: DgModuleItem[]) => {
    return (
      <DashboardModuleGrid
        columns={4}
        layout={viewMode === 'list' ? 'list' : 'grid'}
      >
        {items.map((item) => {
          const badgeMeta = getModuleBadgeMeta(item);
          return (
            <DashboardModuleCard
              key={item.id}
              title={item.title}
              shortTitle={item.shortTitle}
              description={item.description}
              icon={item.icon}
              variant={item.variant}
              badge={badgeMeta?.label}
              badgeTone={badgeMeta?.tone}
              layout={viewMode === 'list' ? 'list' : 'tile'}
              onClick={() => handleOpenModule(item.id)}
            />
          );
        })}
      </DashboardModuleGrid>
    );
  };

  const sidebarActiveItem = useMemo(() => {
    if (!activeModuleId) return 'dashboard';
    const reverseMap: Record<string, string> = {
      'financial-supervision': 'funds',
      'operations-management': 'transactions',
      'client-orders': 'commandes',
      billetage: 'treasury',
      agencies: 'agencies',
      'agency-admins-management': 'members',
      'agents-management': 'members',
      'users-database': 'users',
      'salaries-management': 'salaries',
      'reports-center': 'reports',
      'inter-agency-transfers': 'transfers',
      'debts-management': 'debts',
      'internal-chat': 'chat',
      'internal-numbers': 'internal_directory',
      'connectivity-sync': 'connectivity',
      'audit-logs': 'audit',
      'registration-requests': 'registrations',
    };
    return reverseMap[activeModuleId] || activeModuleId;
  }, [activeModuleId]);

  const totalPendingInterventions =
    metrics.pendingRegistrations +
    metrics.pendingReports +
    metrics.pendingTransfers +
    pendingSalaryClaimsCount +
    pendingClientOrdersCount +
    pendingReplenishmentsCount +
    openAnomaliesCount +
    pendingCashValidationCount +
    metrics.returnedReports;

  return (
    <AppLayout
      title="Direction Générale — Ets AMANI"
      subtitle="Pilotage exécutif, trésorerie multi-devises et supervision réseau"
      activeItem={sidebarActiveItem}
      onNavigate={handleSidebarNavigate}
      onNavigateToChat={() => {
        setActiveModuleId('internal-chat');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }}
    >
      <div className="space-y-4">
        {activeModuleId ? (
          <section className="space-y-4">
            <WorkspaceNavigationHeader
              workspaceTitle="Direction Générale"
              activeModuleTitle={activeModuleMeta?.title || activeModuleId}
              category={
                activeModuleMeta?.category
                  ? MODULE_CATEGORY_LABELS[activeModuleMeta.category]
                  : undefined
              }
              onBack={() => setActiveModuleId(null)}
              backLabel="Centre de pilotage"
            />

            <div className="relative">
              {activeModuleId === 'billetage' && (
                <BilletageModule onClose={() => setActiveModuleId(null)} />
              )}
              {activeModuleId === 'operations-management' && (
                <OperationModule onClose={() => setActiveModuleId(null)} />
              )}
              {activeModuleId === 'client-orders' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5">
                    <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800 p-0.5 text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setClientOrdersSubTab('clients')}
                        className={`whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                          clientOrdersSubTab === 'clients'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Commandes Clients
                        {pendingClientOrdersCount > 0 && (
                          <span className="rounded bg-blue-100 dark:bg-blue-900/60 px-1.5 py-0.5 text-[10px] font-bold text-blue-800 dark:text-blue-300 tabular-nums">
                            {pendingClientOrdersCount}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setClientOrdersSubTab('ravitaillements')}
                        className={`whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                          clientOrdersSubTab === 'ravitaillements'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Ravitaillements Agents
                        {pendingReplenishmentsCount > 0 && (
                          <span className="rounded bg-amber-100 dark:bg-amber-900/60 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                            {pendingReplenishmentsCount}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>
                  {clientOrdersSubTab === 'clients' ? (
                    <CommandesClientsModule
                      onClose={() => setActiveModuleId(null)}
                      onOrdersUpdated={() => void loadDashboardStats()}
                    />
                  ) : (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                      <ReplenishmentOrdersPanel
                        agencies={agencies}
                        onUpdated={() => void loadDashboardStats()}
                      />
                    </div>
                  )}
                </div>
              )}
              {activeModuleId === 'internal-numbers' && (
                <InternalNumbersModule onClose={() => setActiveModuleId(null)} />
              )}
              {activeModuleId === 'connectivity-sync' && (
                <ConnectivityModule onClose={() => setActiveModuleId(null)} />
              )}
              {activeModuleId === 'agencies' && (
                <AgenciesModule onClose={() => setActiveModuleId(null)} />
              )}
              {activeModuleId === 'agency-admins-management' && (
                <AgentManagementModule
                  canManageAllAgencies
                  initialTab="agency_admins"
                  onClose={() => setActiveModuleId(null)}
                />
              )}
              {activeModuleId === 'agents-management' && (
                <AgentManagementModule
                  canManageAllAgencies
                  initialTab="agents"
                  onClose={() => setActiveModuleId(null)}
                />
              )}
              {activeModuleId === 'registration-requests' && (
                <RegistrationRequestsModule onClose={() => setActiveModuleId(null)} />
              )}
              {activeModuleId === 'audit-logs' && (
                <AuditModule onClose={() => setActiveModuleId(null)} />
              )}
              {activeModuleId === 'reports-center' && (
                <ReportsModule onClose={() => setActiveModuleId(null)} />
              )}
              {activeModuleId === 'inter-agency-transfers' && (
                <TreasuryTransfersDebtsModule
                  mode="transfers"
                  onClose={() => setActiveModuleId(null)}
                />
              )}
              {activeModuleId === 'debts-management' && (
                <TreasuryTransfersDebtsModule
                  mode="debts"
                  onClose={() => setActiveModuleId(null)}
                />
              )}
              {activeModuleId === 'internal-chat' && (
                <ChatModule onClose={() => setActiveModuleId(null)} />
              )}
              {activeModuleId === 'salaries-management' && (
                <SalaryModule mode="dg" onClose={() => setActiveModuleId(null)} />
              )}
              {activeModuleId === 'financial-supervision' && (
                <FinancialSupervisionModule
                  mode="dg"
                  initialTab={financialInitialTab}
                  onClose={() => {
                    setFinancialInitialTab(undefined);
                    setActiveModuleId(null);
                  }}
                />
              )}
              {activeModuleId === 'users-database' && (
                <UserDatabaseModule
                  canEdit={!isSuspended}
                  agencies={agencies}
                  onUsersChanged={() => void loadDashboardStats()}
                  onClose={() => setActiveModuleId(null)}
                />
              )}
            </div>
          </section>
        ) : (
          <div className="space-y-3.5">
            {/* Bandeau supérieur unique : Titre, Indicateur Caisse, Actions & Recherche */}
            <section className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 sm:px-4 sm:py-3 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="text-[10px] font-extrabold tracking-wider text-[#C58B39] uppercase">
                      DIRECTION GÉNÉRALE
                    </span>
                    <span aria-hidden="true" className="hidden sm:inline text-slate-300 dark:text-slate-600">·</span>
                    <span className="hidden sm:inline truncate">
                      {metrics.activeAgenciesCount} agences · Supervision réseau & contrôle interne
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5">
                    <div className="flex flex-nowrap items-center gap-2 min-w-0 max-w-full">
                      <UserAvatar user={user} size="xs" showStatus isOnline />
                      <h2
                        title={user?.displayName || 'Directeur Général'}
                        className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight truncate whitespace-nowrap"
                      >
                        Bonjour, {formatCompactUserName(user?.displayName, 16, 'Directeur Général')}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenModule('billetage')}
                      className={[
                        'inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition tabular-nums whitespace-nowrap',
                        pendingCashValidationCount > 0
                          ? 'border-amber-300/90 dark:border-amber-700/80 bg-amber-50/80 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 hover:bg-amber-100/80'
                          : 'border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/50',
                      ].join(' ')}
                      title="Ouvrir les sessions de caisse et billetage"
                    >
                      <Wallet className="h-3 w-3 shrink-0" />
                      <span>
                        {openCashSessionsCount} session{openCashSessionsCount > 1 ? 's' : ''} ouverte{openCashSessionsCount > 1 ? 's' : ''}
                        {pendingCashValidationCount > 0
                          ? ` · ${pendingCashValidationCount} à valider`
                          : ''}
                      </span>
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleOpenModule('financial-supervision')}
                    className="h-9 sm:h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition whitespace-nowrap shrink-0"
                  >
                    Crédits &amp; Fonds
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenModule('inter-agency-transfers')}
                    className="h-9 sm:h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition whitespace-nowrap shrink-0"
                  >
                    Transferts
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenModule('operations-management')}
                    className="h-9 sm:h-8 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-2.5 sm:px-3 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-95 transition whitespace-nowrap shrink-0"
                  >
                    Nouvelle mission
                  </button>
                </div>
              </div>

              {isSuspended && (
                <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 p-2.5 text-amber-900 dark:text-amber-200">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400 mt-0.5" />
                    <div className="space-y-0.5 text-xs">
                      <p className="font-bold">
                        Mandat de Direction Générale momentanément suspendu
                      </p>
                      <p className="text-[11px] opacity-90">
                        Motif : « {dgConfig?.suspensionReason || 'Procédure administrative en cours'} » — consultation uniquement.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <DashboardToolbar
                embedded
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                searchValue={search}
                onSearchChange={setSearch}
                searchPlaceholder="Rechercher un module..."
              />
            </section>

            {/* Résultats immédiats sous la barre de recherche */}
            {search.trim() !== '' && (
              <section aria-label="Résultats de recherche des modules">
                {visibleModules.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-8 text-center">
                    <Grid2X2 className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" />
                    <p className="mt-2 text-xs font-bold text-slate-800 dark:text-slate-200">
                      Aucun module ne correspond à votre recherche
                    </p>
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      className="mt-3 rounded-lg bg-slate-900 dark:bg-[#C58B39] px-3 py-1.5 text-xs font-bold text-white dark:text-[#0B192C]"
                    >
                      Réinitialiser la recherche
                    </button>
                  </div>
                ) : (
                  renderModuleItems(visibleModules)
                )}
              </section>
            )}

            {/* NIVEAU 1 : Binôme financier calibré (Cash Physique USD/CDF & Crédit Virtuel USD/CDF) */}
            <section aria-label="Situation financière multi-devises" className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleOpenModule('billetage')}
                  className="text-left rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400">
                        <Banknote className="h-3.5 w-3.5" />
                      </span>
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 truncate">
                        Cash Physique
                      </span>
                    </div>
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      USD | CDF · {openCashSessionsCount} ouverte{openCashSessionsCount > 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1.5 border-t border-slate-100 dark:border-slate-800 pt-2">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 shrink-0">
                        USD
                      </span>
                      <span className="font-mono text-base sm:text-lg font-black tabular-nums text-emerald-700 dark:text-emerald-400">
                        {totalBilletageUSD.toLocaleString('fr-FR')} $
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 shrink-0">
                        CDF
                      </span>
                      <span className="font-mono text-base sm:text-lg font-black tabular-nums text-slate-900 dark:text-white">
                        {Math.round(totalBilletageCDF).toLocaleString('fr-FR')} CDF
                      </span>
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenModule('financial-supervision')}
                  className="text-left rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400">
                        <Wallet className="h-3.5 w-3.5" />
                      </span>
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 truncate">
                        Crédit Virtuel
                      </span>
                    </div>
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      USD | CDF{smsReconciliationRate !== null ? ` · SMS ${smsReconciliationRate}%` : ''}
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1.5 border-t border-slate-100 dark:border-slate-800 pt-2">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 shrink-0">
                        USD
                      </span>
                      <span className="font-mono text-base sm:text-lg font-black tabular-nums text-blue-700 dark:text-blue-400">
                        {virtualCreditUSD.toLocaleString('fr-FR')} $
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 shrink-0">
                        CDF
                      </span>
                      <span className="font-mono text-base sm:text-lg font-black tabular-nums text-slate-900 dark:text-white">
                        {Math.round(virtualCreditCDF).toLocaleString('fr-FR')} CDF
                      </span>
                    </div>
                  </div>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleOpenModule('agencies')}
                  className="text-left rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="text-[10px] font-bold uppercase tracking-wider">Agences</span>
                    <Building2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  </div>
                  <p className="mt-1 text-lg font-black tabular-nums text-slate-900 dark:text-white">
                    {metrics.activeAgenciesCount}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                    {metrics.agencyAdmins} admin(s) actifs
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenModule('agents-management')}
                  className="text-left rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="text-[10px] font-bold uppercase tracking-wider">Agents</span>
                    <Users className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
                  </div>
                  <p className="mt-1 text-lg font-black tabular-nums text-slate-900 dark:text-white">
                    {metrics.activeAgents}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                    {metrics.clientsAndSubscribers} clients/abonnés
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenModule('operations-management')}
                  className="text-left rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="text-[10px] font-bold uppercase tracking-wider">Missions</span>
                    <Activity className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  </div>
                  <p className="mt-1 text-lg font-black tabular-nums text-slate-900 dark:text-white">
                    {metrics.activeOps}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                    {metrics.completedOps} terminée(s)
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenModule('inter-agency-transfers')}
                  className="text-left rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="text-[10px] font-bold uppercase tracking-wider">Transferts</span>
                    <ArrowLeftRight className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  </div>
                  <p className="mt-1 text-lg font-black tabular-nums text-slate-900 dark:text-white">
                    {metrics.pendingTransfers}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                    {metrics.totalTransfers} au total
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenModule('reports-center')}
                  className="col-span-2 sm:col-span-1 text-left rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="text-[10px] font-bold uppercase tracking-wider">Rapports</span>
                    <FileText className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <p className="mt-1 text-lg font-black tabular-nums text-slate-900 dark:text-white">
                    {reports.length}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                    {metrics.pendingReports} à valider
                  </p>
                </button>
              </div>
            </section>

            {/* Grille unifiée de modules (sans titres de groupes) */}
            {search.trim() === '' && (
              <section aria-label="Modules de direction">
                {renderModuleItems(visibleModules)}
              </section>
            )}

            {/* NIVEAU 2 : Alertes & interventions en attente */}
            <section
              aria-label="Alertes et interventions en attente"
              className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  {totalPendingInterventions > 0 ? (
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  )}
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                    Alertes & interventions en attente
                  </h3>
                </div>
                <span className="text-[11px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                  {totalPendingInterventions === 0
                    ? 'Aucune action urgente'
                    : `${totalPendingInterventions} dossier(s) à traiter`}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => handleOpenModule('registration-requests')}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-2 text-left hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <UserCheck className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                      Inscriptions
                    </span>
                  </div>
                  <span className="font-mono text-xs font-black tabular-nums text-slate-900 dark:text-white">
                    {metrics.pendingRegistrations}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenModule('reports-center')}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-2 text-left hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ClipboardCheck className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                      Rapports soumis
                    </span>
                  </div>
                  <span className="font-mono text-xs font-black tabular-nums text-slate-900 dark:text-white">
                    {metrics.pendingReports}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenModule('inter-agency-transfers')}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-2 text-left hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                      Transferts en attente
                    </span>
                  </div>
                  <span className="font-mono text-xs font-black tabular-nums text-slate-900 dark:text-white">
                    {metrics.pendingTransfers}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenModule('salaries-management')}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-2 text-left hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Wallet className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                      Avances / Paie
                    </span>
                  </div>
                  <span className="font-mono text-xs font-black tabular-nums text-slate-900 dark:text-white">
                    {pendingSalaryClaimsCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenModule('audit-logs')}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-2 text-left hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                      Anomalies ouvertes
                    </span>
                  </div>
                  <span className="font-mono text-xs font-black tabular-nums text-rose-700 dark:text-rose-400">
                    {openAnomaliesCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenModule('billetage')}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-2 text-left hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                      Caisses à valider
                    </span>
                  </div>
                  <span className="font-mono text-xs font-black tabular-nums text-slate-900 dark:text-white">
                    {pendingCashValidationCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setClientOrdersSubTab('ravitaillements');
                    handleOpenModule('client-orders');
                  }}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-2 text-left hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Wallet className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                      Ravitaillements agents
                    </span>
                  </div>
                  <span className="font-mono text-xs font-black tabular-nums text-amber-700 dark:text-amber-400">
                    {pendingReplenishmentsCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenModule('financial-supervision')}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-2 text-left hover:border-[#C58B39]/60 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Activity className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                      Taux rapprochement SMS
                    </span>
                  </div>
                  <span className="font-mono text-xs font-black tabular-nums text-slate-900 dark:text-white">
                    {smsReconciliationRate !== null ? `${smsReconciliationRate}%` : '—'}
                  </span>
                </button>
              </div>
            </section>

            {/* NIVEAU 3 : Activités récentes, opérations & réseau d'agences */}
            <section aria-label="Activités récentes et suivi réseau" className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {/* Activité 7j + dernières missions */}
              <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Activité des 7 derniers jours & missions récentes
                    </h3>
                    <p className="text-[10px] text-slate-400">Données locales & synchronisées</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenModule('operations-management')}
                    className="text-[11px] font-bold text-[#C58B39] hover:underline"
                  >
                    Opérations
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1.5 items-end h-16 pt-1 border-b border-slate-100 dark:border-slate-800 pb-2">
                  {last7DaysData.map((d, i) => {
                    const maxVal = Math.max(
                      4,
                      ...last7DaysData.map((x) => x.opsCount + x.transfersCount)
                    );
                    const pct = Math.min(100, ((d.opsCount + d.transfersCount) / maxVal) * 100);
                    return (
                      <div key={i} className="flex flex-col items-center gap-1 h-full justify-end">
                        <div className="w-full max-w-[18px] flex items-end justify-center gap-0.5 h-10">
                          <div
                            style={{ height: `${Math.max(10, pct)}%` }}
                            className="w-2 rounded-t-xs bg-[#0B192C] dark:bg-slate-300"
                            title={`${d.opsCount} op. / ${d.transfersCount} tr.`}
                          />
                        </div>
                        <span className="text-[9px] capitalize text-slate-400">{d.label}</span>
                      </div>
                    );
                  })}
                </div>

                {recentOperations.length === 0 ? (
                  <p className="text-xs text-slate-400 py-2 text-center">
                    Aucune opération récente enregistrée.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {recentOperations.map((op) => (
                      <button
                        key={op.id}
                        type="button"
                        onClick={() => handleOpenModule('operations-management')}
                        className="w-full py-1.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 px-1 rounded transition"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {op.title}
                          </p>
                          <p className="text-[10px] text-slate-400 truncate tabular-nums">
                            {op.operationNumber} · {op.agencyName || 'Réseau'}
                          </p>
                        </div>
                        <span className="text-[10px] font-bold uppercase text-slate-600 dark:text-slate-300 shrink-0">
                          {op.status}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Réseau d'agences & derniers transferts */}
              <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                    Supervision des agences & transferts récents
                  </h3>
                  <button
                    type="button"
                    onClick={() => handleOpenModule('agencies')}
                    className="text-[11px] font-bold text-[#C58B39] hover:underline"
                  >
                    Agences
                  </button>
                </div>

                {agencySummaries.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    Aucune agence enregistrée dans le réseau.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {agencySummaries.map((ag) => (
                      <button
                        key={ag.id}
                        type="button"
                        onClick={() => handleOpenModule('agencies')}
                        className="w-full py-1.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 px-1 rounded transition"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                            {ag.name}
                          </p>
                          <p className="text-[10px] text-slate-400 truncate">
                            {ag.city} · Code {ag.code} · {ag.agOps} op.
                          </p>
                        </div>
                        <span className="text-xs font-bold tabular-nums text-slate-900 dark:text-white shrink-0">
                          ${ag.agTransfers.toLocaleString('en-US')}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>

          </div>
        )}
      </div>
    </AppLayout>
  );
}
