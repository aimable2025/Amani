import {
  Activity,
  ArrowLeftRight,
  Banknote,
  ClipboardList,
  Coins,
  FileText,
  History,
  MessageSquare,
  Scale,
  Users,
  Wallet,
  WalletCards,
  Wifi,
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
import BilletageModule from './components/BilletageModule';
import OperationModule from './components/OperationModule';
import AgentManagementModule from './components/AgentManagementModule';
import ConnectivityModule from './components/ConnectivityModule';
import ReportsModule from './components/ReportsModule';
import ChatModule from './components/ChatModule';
import TreasuryTransfersDebtsModule from './components/TreasuryTransfersDebtsModule';
import SalaryModule from './components/SalaryModule';
import AuditModule from './components/AuditModule';
import CommandesClientsModule from './components/CommandesClientsModule';
import FinancialSupervisionModule from './components/FinancialSupervisionModule';
import UnifiedExecutiveOverview from '../../components/dashboard/UnifiedExecutiveOverview';
import { db } from '../../lib/db';
import { getAgency } from '../../services/AgencyService';
import { getAgencyUsers } from '../../services/AgencyUserService';
import { computeConsolidatedAgencyLiquidity } from '../../services/CashSessionService';
import { fetchScopedClientOrders } from '../../services/ClientOrderService';
import { startFinancialNotificationWatcher } from '../../services/LocalNotificationService';

type ModuleId =
  | 'funds'
  | 'billetage'
  | 'operations'
  | 'commandes'
  | 'agents'
  | 'connectivity'
  | 'reports'
  | 'chat'
  | 'transfers'
  | 'debts'
  | 'salaries'
  | 'audit';

const AGENCY_MODULES_META: Record<
  ModuleId,
  { title: string; shortTitle: string; description: string; category: string; icon: typeof WalletCards }
> = {
  funds: {
    title: 'Crédits Virtuels & Fonds Agents',
    shortTitle: 'Crédits & Fonds',
    description: 'Soldes USD/CDF par agent, réapprovisionnements, remises cash, rapprochement SMS et inventaires.',
    category: 'Caisse & Finances',
    icon: Wallet,
  },
  billetage: {
    title: 'Billetage de Caisse & Coffre',
    shortTitle: 'Billetage',
    description: 'Comptage contradictoire quotidien des devises USD et CDF.',
    category: 'Caisse & Finances',
    icon: WalletCards,
  },
  salaries: {
    title: 'Salaires & Guichet Payeur',
    shortTitle: 'Salaires',
    description: "Décaissement des salaires et avances autorisés pour l'agence.",
    category: 'Caisse & Finances',
    icon: Coins,
  },
  operations: {
    title: 'Missions & Opérations Agence',
    shortTitle: 'Missions',
    description: 'Affectation des tâches opérationnelles aux agents et suivi.',
    category: 'Missions & Mouvements',
    icon: Activity,
  },
  commandes: {
    title: 'Commandes & Réclamations Clients',
    shortTitle: 'Commandes',
    description: 'Réception, affectation aux agents et décision sur les réclamations/restitutions.',
    category: 'Missions & Mouvements',
    icon: ClipboardList,
  },
  reports: {
    title: "Rapports d'Agence & Exports",
    shortTitle: 'Rapports',
    description: "États financiers, opérationnels et clôtures de l'agence.",
    category: 'Rapports & Audit',
    icon: FileText,
  },
  transfers: {
    title: 'Transferts Inter-Agences',
    shortTitle: 'Transferts',
    description: 'Mouvements de fonds inter-succursales et ravitaillements.',
    category: 'Missions & Mouvements',
    icon: ArrowLeftRight,
  },
  debts: {
    title: 'Suivi des Dettes & Créances',
    shortTitle: 'Dettes',
    description: 'Enregistrement et suivi des dettes clients, agents et entreprise.',
    category: 'Caisse & Finances',
    icon: Scale,
  },
  chat: {
    title: 'Chat Interne & Annonces',
    shortTitle: 'Chat & Notes',
    description: "Messagerie d'agence et notes de service officielles.",
    category: 'Personnel & Communication',
    icon: MessageSquare,
  },
  agents: {
    title: "Gestion des Agents de l'Agence",
    shortTitle: 'Agents',
    description: 'Polyvalence de guichet et affectation des services autorisés.',
    category: 'Personnel & Communication',
    icon: Users,
  },
  connectivity: {
    title: 'Disponibilité & Synchronisation',
    shortTitle: 'Synchro',
    description: 'Stockage local sécurisé et liaison avec le siège central.',
    category: 'Rapports & Audit',
    icon: Wifi,
  },
  audit: {
    title: "Journal d'Activité & Audit",
    shortTitle: 'Audit',
    description: "Traçabilité horodatée des actions et mouvements de caisse.",
    category: 'Rapports & Audit',
    icon: History,
  },
};

const AGENCY_MODULE_CARDS: Array<{
  id: ModuleId;
  pole: string;
  title: string;
  shortTitle: string;
  description: string;
  icon: typeof WalletCards;
  variant: 'default' | 'primary' | 'success' | 'warning' | 'danger';
  badge?: string;
}> = [
  {
    id: 'funds',
    pole: '01. Caisse & Finances Locales',
    title: 'Crédits Virtuels & Fonds Agents',
    shortTitle: 'Crédits & Fonds',
    description: 'Supervision des stocks cash/virtuel USD & CDF, remises cash, inventaires et anomalies.',
    icon: Wallet,
    variant: 'primary',
    badge: 'USD/CDF',
  },
  {
    id: 'billetage',
    pole: '01. Caisse & Finances Locales',
    title: 'Billetage de Caisse & Coffre',
    shortTitle: 'Billetage',
    description: 'Comptage contradictoire quotidien USD et CDF.',
    icon: WalletCards,
    variant: 'success',
  },
  {
    id: 'salaries',
    pole: '01. Caisse & Finances Locales',
    title: 'Salaires & Guichet Payeur',
    shortTitle: 'Salaires',
    description: "Décaissement des salaires et avances autorisés.",
    icon: Coins,
    variant: 'success',
    badge: 'Paie',
  },
  {
    id: 'debts',
    pole: '01. Caisse & Finances Locales',
    title: 'Suivi des Dettes & Créances',
    shortTitle: 'Dettes',
    description: 'Dettes clients, agents et entreprise, et remboursements.',
    icon: Scale,
    variant: 'warning',
  },
  {
    id: 'operations',
    pole: '02. Missions & Mouvements',
    title: 'Missions & Opérations',
    shortTitle: 'Missions',
    description: 'Affectation des tâches aux agents et suivi.',
    icon: Activity,
    variant: 'primary',
  },
  {
    id: 'commandes',
    pole: '02. Missions & Mouvements',
    title: 'Commandes & Réclamations Clients',
    shortTitle: 'Commandes',
    description: 'Commandes clients/abonnés, affectation agents et restitutions.',
    icon: ClipboardList,
    variant: 'primary',
  },
  {
    id: 'transfers',
    pole: '02. Missions & Mouvements',
    title: 'Transferts Inter-Agences',
    shortTitle: 'Transferts',
    description: 'Mouvements de fonds inter-succursales.',
    icon: ArrowLeftRight,
    variant: 'primary',
  },
  {
    id: 'chat',
    pole: '03. Personnel & Communication',
    title: 'Chat Interne & Annonces',
    shortTitle: 'Chat & Notes',
    description: "Messagerie d'agence et notes de service.",
    icon: MessageSquare,
    variant: 'primary',
  },
  {
    id: 'agents',
    pole: '03. Personnel & Communication',
    title: "Gestion des Agents de l'Agence",
    shortTitle: 'Agents',
    description: 'Polyvalence de guichet et services autorisés.',
    icon: Users,
    variant: 'warning',
  },
  {
    id: 'reports',
    pole: '04. Rapports & Infrastructure',
    title: "Rapports d'Agence & Exports",
    shortTitle: 'Rapports',
    description: "États financiers et clôtures PDF / Excel.",
    icon: FileText,
    variant: 'success',
  },
  {
    id: 'connectivity',
    pole: '04. Rapports & Infrastructure',
    title: 'Disponibilité & Synchronisation',
    shortTitle: 'Synchro',
    description: 'Stockage local et liaison serveur central.',
    icon: Wifi,
    variant: 'default',
  },
  {
    id: 'audit',
    pole: '04. Rapports & Infrastructure',
    title: "Journal d'Activité & Audit",
    shortTitle: 'Audit',
    description: "Traçabilité horodatée de l'agence.",
    icon: History,
    variant: 'danger',
  },
];

export default function AdministrateurAgenceDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activeModule, setActiveModule] = useState<ModuleId | null>(null);
  const [resolvedAgencyName, setResolvedAgencyName] = useState<string | null>(null);

  const agencyName = resolvedAgencyName || user?.agencyId || 'Agence Centrale';

  const [totalUsd, setTotalUsd] = useState(0);
  const [totalCdf, setTotalCdf] = useState(0);
  const [virtualCreditUsd, setVirtualCreditUsd] = useState(0);
  const [virtualCreditCdf, setVirtualCreditCdf] = useState(0);
  const [openCashSessionsCount, setOpenCashSessionsCount] = useState(0);
  const [pendingCashValidationCount, setPendingCashValidationCount] = useState(0);
  const [openAnomaliesCount, setOpenAnomaliesCount] = useState(0);
  const [smsReconciliationRate, setSmsReconciliationRate] = useState<number | null>(null);
  const [activeAgentsCount, setActiveAgentsCount] = useState(0);
  const [activeOperationsCount, setActiveOperationsCount] = useState(0);
  const [pendingClientOrdersCount, setPendingClientOrdersCount] = useState(0);
  const [pendingTransfersCount, setPendingTransfersCount] = useState(0);
  const [pendingReportsCount, setPendingReportsCount] = useState(0);
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<DashboardViewMode>('grid');

  useEffect(() => {
    let isMounted = true;

    async function loadStats() {
      try {
        const agencyId = user?.agencyId;
        if (agencyId) {
          const agencyDoc = await getAgency(agencyId);
          if (isMounted && agencyDoc?.name) {
            setResolvedAgencyName(agencyDoc.name);
          }
        }

        const [liquidity, ops, allAnomalies, allSms, allTransfers, allReports] = await Promise.all([
          computeConsolidatedAgencyLiquidity(agencyId),
          db.operations.toArray(),
          db.financialAnomalies.toArray(),
          db.smsOperations.toArray(),
          db.interAgencyTransfers.toArray(),
          db.reports.toArray(),
        ]);

        const usdSum = liquidity.physicalCashUSD;
        const cdfSum = liquidity.physicalCashCDF;

        const agencyOps = ops.filter(
          (o) =>
            (!agencyId || o.agencyId === agencyId) &&
            (o.status === 'en_cours' || o.status === 'cree' || o.status === 'assigne')
        );

        const scopedAnomalies = allAnomalies.filter(
          (a) => (!agencyId || a.agencyId === agencyId) && a.status !== 'cloturee'
        );
        const scopedSms = allSms.filter((s) => !agencyId || s.agencyId === agencyId);
        const smsMatched = scopedSms.filter(
          (s) => s.reconciliationStatus === 'matched' || s.reconciliationStatus === 'validated' || s.status === 'matched' || s.status === 'validated'
        ).length;

        const scopedPendingTransfers = allTransfers.filter(
          (t) =>
            t.status === 'en_attente_validation' &&
            (!agencyId || t.sourceAgencyId === agencyId || t.targetAgencyId === agencyId)
        ).length;

        const scopedPendingReports = allReports.filter(
          (r) =>
            (r.status === 'soumis' || r.status === 'en_examen' || r.status === 'retourne') &&
            (!agencyId || r.agencyId === agencyId)
        ).length;

        let agentsCount = 0;
        if (agencyId) {
          const agencyUsers = await getAgencyUsers(agencyId);
          agentsCount = agencyUsers.filter((u) => u.status === 'active' && u.role === 'agent').length;
        }

        let pendingOrdersCount = 0;
        if (user) {
          const scopedOrders = await fetchScopedClientOrders(user, false);
          pendingOrdersCount = scopedOrders.filter(
            (o) =>
              o.status === 'soumise' ||
              o.status === 'prise_en_charge' ||
              o.status === 'en_cours' ||
              o.status === 'en_attente_info'
          ).length;
        }

        if (isMounted) {
          setTotalUsd(usdSum);
          setTotalCdf(cdfSum);
          setVirtualCreditUsd(liquidity.virtualCreditUSD);
          setVirtualCreditCdf(liquidity.virtualCreditCDF);
          setOpenCashSessionsCount(liquidity.openSessionsCount);
          setPendingCashValidationCount(liquidity.pendingCloseSessionsCount);
          setOpenAnomaliesCount(scopedAnomalies.length);
          setSmsReconciliationRate(
            scopedSms.length > 0 ? Math.round((smsMatched / scopedSms.length) * 100) : null
          );
          setActiveOperationsCount(agencyOps.length);
          setActiveAgentsCount(agentsCount);
          setPendingClientOrdersCount(pendingOrdersCount);
          setPendingTransfersCount(scopedPendingTransfers);
          setPendingReportsCount(scopedPendingReports);
        }
      } catch (err) {
        console.warn('[Ets AMANI] Erreur chargement statistiques agence :', err);
      }
    }

    void loadStats();
    const interval = setInterval(loadStats, 8000);
    const stopFinanceWatcher = startFinancialNotificationWatcher(user);
    return () => {
      isMounted = false;
      clearInterval(interval);
      stopFinanceWatcher();
    };
  }, [user?.agencyId, user?.uid]);

  const handleSidebarNavigate = (item: string) => {
    if (item === 'profile') {
      navigate('/profil');
      return;
    }
    const map: Record<string, ModuleId | null> = {
      dashboard: null,
      overview: null,
      funds: 'funds',
      'financial-supervision': 'funds',
      financial_supervision: 'funds',
      operations: 'operations',
      transactions: 'operations',
      commandes: 'commandes',
      orders: 'commandes',
      'client-orders': 'commandes',
      treasury: 'billetage',
      billetage: 'billetage',
      members: 'agents',
      reports: 'reports',
      transfers: 'transfers',
      debts: 'debts',
      accounting: 'transfers',
      salaries: 'salaries',
      chat: 'chat',
      audit: 'audit',
      incidents: 'audit',
      connectivity: 'connectivity',
      settings: 'connectivity',
    };
    if (item in map) {
      setActiveModule(map[item]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const sidebarActiveItem = useMemo(() => {
    if (!activeModule) return 'dashboard';
    const reverseMap: Record<ModuleId, string> = {
      funds: 'funds',
      billetage: 'treasury',
      operations: 'transactions',
      commandes: 'commandes',
      agents: 'members',
      connectivity: 'connectivity',
      reports: 'reports',
      chat: 'chat',
      transfers: 'transfers',
      debts: 'debts',
      salaries: 'salaries',
      audit: 'audit',
    };
    return reverseMap[activeModule] || activeModule;
  }, [activeModule]);

  return (
    <AppLayout
      title={`Administration — ${agencyName}`}
      subtitle="Gestion opérationnelle, caisse locale et affectation des agents"
      activeItem={sidebarActiveItem}
      onNavigate={handleSidebarNavigate}
      onNavigateToChat={() => {
        setActiveModule('chat');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }}
    >
      <div className="space-y-4">
        {activeModule ? (
          <div className="space-y-4">
            <WorkspaceNavigationHeader
              workspaceTitle={`Administration — ${agencyName}`}
              activeModuleTitle={AGENCY_MODULES_META[activeModule]?.title || activeModule}
              category={AGENCY_MODULES_META[activeModule]?.category}
              backLabel="Accueil Agence"
              onBack={() => setActiveModule(null)}
            />

            <div className="relative">
              {activeModule === 'funds' && (
                <FinancialSupervisionModule
                  mode="agency_admin"
                  onClose={() => setActiveModule(null)}
                />
              )}
              {activeModule === 'billetage' && (
                <BilletageModule onClose={() => setActiveModule(null)} />
              )}
              {activeModule === 'operations' && (
                <OperationModule onClose={() => setActiveModule(null)} />
              )}
              {activeModule === 'commandes' && (
                <CommandesClientsModule onClose={() => setActiveModule(null)} />
              )}
              {activeModule === 'agents' && (
                <AgentManagementModule
                  currentAgencyId={user?.agencyId}
                  onClose={() => setActiveModule(null)}
                />
              )}
              {activeModule === 'connectivity' && (
                <ConnectivityModule onClose={() => setActiveModule(null)} />
              )}
              {activeModule === 'reports' && (
                <ReportsModule onClose={() => setActiveModule(null)} />
              )}
              {activeModule === 'chat' && (
                <ChatModule onClose={() => setActiveModule(null)} />
              )}
              {activeModule === 'transfers' && (
                <TreasuryTransfersDebtsModule
                  mode="transfers"
                  onClose={() => setActiveModule(null)}
                />
              )}
              {activeModule === 'debts' && (
                <TreasuryTransfersDebtsModule
                  mode="debts"
                  onClose={() => setActiveModule(null)}
                />
              )}
              {activeModule === 'salaries' && (
                <SalaryModule mode="agent" onClose={() => setActiveModule(null)} />
              )}
              {activeModule === 'audit' && (
                <AuditModule
                  agencyIdFilter={user?.agencyId}
                  agencyName={agencyName || undefined}
                  onClose={() => setActiveModule(null)}
                />
              )}
            </div>
          </div>
        ) : (
          <UnifiedExecutiveOverview
            kicker="ADMINISTRATION D'AGENCE"
            titleLeadingSlot={<UserAvatar user={user} size="xs" showStatus isOnline />}
            title={`Bonjour, ${formatCompactUserName(user?.displayName, 16, 'Responsable')}`}
            subtitle={`Agence ${agencyName} · Vue opérationnelle et caisse locale`}
            agencyIdFilter={user?.agencyId}
            isSearching={search.trim() !== ''}
            topToolbar={
              <DashboardToolbar
                embedded
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                searchValue={search}
                onSearchChange={setSearch}
                searchPlaceholder="Rechercher un module d'agence..."
              />
            }
            extraKpisSlot={
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveModule('billetage');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="text-left rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 hover:border-[#C58B39]/60 transition"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400">
                          <Banknote className="h-3.5 w-3.5" />
                        </span>
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 truncate">
                          Cash Physique Agence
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
                          {totalUsd.toLocaleString('fr-FR')} $
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 shrink-0">
                          CDF
                        </span>
                        <span className="font-mono text-base sm:text-lg font-black tabular-nums text-slate-900 dark:text-white">
                          {Math.round(totalCdf).toLocaleString('fr-FR')} CDF
                        </span>
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveModule('funds');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="text-left rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 hover:border-[#C58B39]/60 transition"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400">
                          <Wallet className="h-3.5 w-3.5" />
                        </span>
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 truncate">
                          Crédit Virtuel Agence
                        </span>
                      </div>
                      <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        USD | CDF
                      </span>
                    </div>
                    <div className="mt-2.5 space-y-1.5 border-t border-slate-100 dark:border-slate-800 pt-2">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 shrink-0">
                          USD
                        </span>
                        <span className="font-mono text-base sm:text-lg font-black tabular-nums text-blue-700 dark:text-blue-400">
                          {virtualCreditUsd.toLocaleString('fr-FR')} $
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 shrink-0">
                          CDF
                        </span>
                        <span className="font-mono text-base sm:text-lg font-black tabular-nums text-slate-900 dark:text-white">
                          {Math.round(virtualCreditCdf).toLocaleString('fr-FR')} CDF
                        </span>
                      </div>
                    </div>
                  </button>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Sessions Caisse
                    </span>
                    <p className="mt-1 text-lg font-black tabular-nums text-slate-900 dark:text-white">
                      {openCashSessionsCount}
                    </p>
                    <p className="text-[10px] text-slate-400 tabular-nums">
                      {pendingCashValidationCount > 0
                        ? `${pendingCashValidationCount} clôture(s) à valider`
                        : 'Ouvertes au guichet'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Agents / Missions
                    </span>
                    <p className="mt-1 text-lg font-black tabular-nums text-amber-600 dark:text-amber-400">
                      {activeAgentsCount} / {activeOperationsCount}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Anomalies Ouvertes
                    </span>
                    <p className="mt-1 text-lg font-black tabular-nums text-rose-600 dark:text-rose-400">
                      {openAnomaliesCount}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Rapprochement SMS
                    </span>
                    <p className="mt-1 text-lg font-black tabular-nums text-cyan-600 dark:text-cyan-400">
                      {smsReconciliationRate !== null ? `${smsReconciliationRate}%` : '—'}
                    </p>
                  </div>
                </div>
              </div>
            }
            topModulesSlot={(() => {
              const q = search.trim().toLowerCase();
              const filteredModules = q
                ? AGENCY_MODULE_CARDS.filter(
                    (m) =>
                      m.title.toLowerCase().includes(q) ||
                      m.shortTitle.toLowerCase().includes(q) ||
                      m.description.toLowerCase().includes(q)
                  )
                : AGENCY_MODULE_CARDS;

              if (filteredModules.length === 0) {
                return (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-8 text-center">
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Aucun module d&apos;agence ne correspond à votre recherche
                    </p>
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      className="mt-3 rounded-lg bg-slate-900 dark:bg-[#C58B39] px-3 py-1.5 text-xs font-bold text-white dark:text-[#0B192C]"
                    >
                      Réinitialiser la recherche
                    </button>
                  </div>
                );
              }

              const getAgencyBadgeMeta = (
                mod: (typeof AGENCY_MODULE_CARDS)[number]
              ): { label: string; tone: DashboardBadgeTone } | undefined => {
                if (mod.id === 'audit' && openAnomaliesCount > 0) {
                  return { label: `${openAnomaliesCount}`, tone: 'danger' };
                }
                if (mod.id === 'billetage' && pendingCashValidationCount > 0) {
                  return { label: `${pendingCashValidationCount}`, tone: 'warning' };
                }
                if (mod.id === 'commandes' && pendingClientOrdersCount > 0) {
                  return { label: `${pendingClientOrdersCount}`, tone: 'warning' };
                }
                if (mod.id === 'transfers' && pendingTransfersCount > 0) {
                  return { label: `${pendingTransfersCount}`, tone: 'warning' };
                }
                if (mod.id === 'reports' && pendingReportsCount > 0) {
                  return { label: `${pendingReportsCount}`, tone: 'warning' };
                }
                if (mod.id === 'operations' && activeOperationsCount > 0) {
                  return { label: `${activeOperationsCount}`, tone: 'neutral' };
                }
                if (mod.id === 'agents' && activeAgentsCount > 0) {
                  return { label: `${activeAgentsCount}`, tone: 'neutral' };
                }
                return mod.badge ? { label: mod.badge, tone: 'neutral' } : undefined;
              };

              return (
                <DashboardModuleGrid
                  columns={4}
                  layout={viewMode === 'list' ? 'list' : 'grid'}
                >
                  {filteredModules.map((item) => {
                    const badgeMeta = getAgencyBadgeMeta(item);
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
                        onClick={() => {
                          setActiveModule(item.id);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                      />
                    );
                  })}
                </DashboardModuleGrid>
              );
            })()}
            onNewTransfer={() => setActiveModule('transfers')}
            onNewOperation={() => setActiveModule('operations')}
            onViewAgencies={() => setActiveModule('agents')}
            onViewTransfers={() => setActiveModule('transfers')}
            onViewReports={() => setActiveModule('reports')}
            onViewOperations={() => setActiveModule('operations')}
          />
        )}
      </div>
    </AppLayout>
  );
}
