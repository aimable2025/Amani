import {
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  ClipboardList,
  Coins,
  Eye,
  EyeOff,
  FileText,
  Flame,
  MessageSquare,
  Share2,
  Shield,
  ShieldCheck,
  Sliders,
  Smartphone,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  Wifi,
  X,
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
import ChatModule from './components/ChatModule';
import AuditModule from './components/AuditModule';
import BilletageModule from './components/BilletageModule';
import OperationModule from './components/OperationModule';
import TreasuryTransfersDebtsModule from './components/TreasuryTransfersDebtsModule';
import ReportsModule from './components/ReportsModule';
import ConnectivityModule from './components/ConnectivityModule';
import SystemConfigModule from './components/SystemConfigModule';
import SystemFirebaseModule from './components/SystemFirebaseModule';
import SystemSecurityModule from './components/SystemSecurityModule';
import RegistrationRequestsModule from './components/RegistrationRequestsModule';
import DirectorGeneralGovernanceModule from './components/DirectorGeneralGovernanceModule';
import AgenciesModule from './components/AgenciesModule';
import InternalNumbersModule from './components/InternalNumbersModule';
import CommandesClientsModule from './components/CommandesClientsModule';
import FinancialSupervisionModule from './components/FinancialSupervisionModule';
import UserDatabaseModule from './components/UserDatabaseModule';
import UnifiedExecutiveOverview from '../../components/dashboard/UnifiedExecutiveOverview';
import { db } from '../../lib/db';
import { getAgencies, type Agency } from '../../services/AgencyService';
import { startFinancialNotificationWatcher } from '../../services/LocalNotificationService';
import {
  appointDirectorGeneral,
  createAdministrativeUser,
  getAllSystemUsers,
  reconcileLegacyUserUid,
  type ManagedUser,
} from '../../services/SystemUserService';
import { saveUserRecordChanges } from '../../services/UserDatabaseService';
import { SelectWithOther } from '../../components/common/FormChoiceControls';
import { appendCustomPrecision } from '../../utils/customFormChoices';

const CREATE_USER_ROLE_OPTIONS = [
  { value: 'directeur_general', label: 'Directeur Général (DG)' },
  { value: 'administrateur_agence', label: "Administrateur d'Agence" },
  { value: 'agent:guichetier', label: 'Agent — Guichetier / Caissier' },
  { value: 'agent:comptable', label: 'Agent — Comptable' },
  { value: 'agent:agent_change', label: 'Agent — Agent de Change (USD / CDF)' },
  { value: 'agent:agent_virtuel', label: 'Agent — Agent Virtuel' },
  { value: 'agent:agent_vodae', label: 'Agent — Agent Vodacom / M-Pesa' },
  { value: 'agent:agent_operateur_mobile', label: 'Agent — Agent Opérateur Mobile' },
  { value: 'agent:agent_terrain', label: 'Agent — Agent de Terrain' },
  { value: 'agent:chauffeur', label: 'Agent — Chauffeur' },
  { value: 'agent:cleaner', label: "Agent — Agent d'Entretien (Cleaner)" },
  { value: 'abonne', label: 'Abonné Privilégié' },
  { value: 'client', label: 'Client Certifié' },
];
import type { UserCategory, UserFunction, UserRole } from '../../types/auth';

type ActiveView =
  | 'overview'
  | 'financial_supervision'
  | 'billetage'
  | 'operations'
  | 'commandes'
  | 'transfers'
  | 'reports'
  | 'chat'
  | 'internal_numbers'
  | 'dg_governance'
  | 'agencies'
  | 'users'
  | 'audit'
  | 'connectivity'
  | 'firebase'
  | 'config'
  | 'security'
  | 'registrations';

const SYSTEM_VIEWS_META: Record<
  ActiveView,
  { title: string; description: string; category: string }
> = {
  overview: {
    title: "Vue d'ensemble",
    description: 'Supervision technique, sécurité & gestion des comptes privilégiés',
    category: 'Console',
  },
  financial_supervision: {
    title: 'Crédits Virtuels & Supervision Financière',
    description: 'Dotations, suivi USD/CDF par agent, rapprochement SMS, inventaires et grand livre immuable',
    category: 'Supervision Financière',
  },
  billetage: {
    title: 'Billetage & Contrôle de Caisse',
    description: 'Comptage physique USD/CDF, sessions de guichet, écarts et validations supervisées',
    category: 'Trésorerie',
  },
  operations: {
    title: 'Opérations de Caisse & Réseau',
    description: 'Gestion des dépôts, retraits, changes et virements',
    category: 'Opérations',
  },
  commandes: {
    title: 'Commandes & Réclamations Clients',
    description: 'Supervision des commandes, réclamations et demandes de restitution clients & abonnés',
    category: 'Opérations',
  },
  transfers: {
    title: 'Transferts Inter-Agences',
    description: 'Ordres de transferts, validations et traçabilité des fonds',
    category: 'Trésorerie',
  },
  reports: {
    title: 'Rapports & Synthèses d’Activité',
    description: 'Centralisation des rapports d’activité, soumissions et validations',
    category: 'Rapports',
  },
  chat: {
    title: 'Chat Interne & Notes Officielles',
    description: 'Messagerie instantanée interne et diffusion des notes de service',
    category: 'Communication',
  },
  internal_numbers: {
    title: 'Flotte Numéros & Supervision SMS',
    description: 'Supervision de la flotte téléphonique interne et flux SMS',
    category: 'Infrastructure',
  },
  dg_governance: {
    title: 'Gouvernance du Directeur Général',
    description: 'Supervision statutaire, nomination, suspension et remplacement du DG',
    category: 'Gouvernance',
  },
  agencies: {
    title: 'Base de données des agences',
    description: "Registre unifié Cloud Firestore & Dexie des succursales, guichets, responsables et exports",
    category: 'Réseau',
  },
  users: {
    title: 'Base de données utilisateurs',
    description: 'Registre unifié Cloud Firestore & Dexie, rôles RBAC, agences et exports',
    category: 'Personnel',
  },
  registrations: {
    title: "Demandes d'inscription",
    description: 'Examen des pièces justificatives et approbation des nouveaux comptes',
    category: 'Conformité',
  },
  audit: {
    title: "Journal d'audit système",
    description: "Traçabilité immuable de l'ensemble des événements techniques et administratifs",
    category: 'Audit & Sécurité',
  },
  connectivity: {
    title: 'Synchronisation & Stockage Local',
    description: 'État de la base locale et transmission vers le serveur central',
    category: 'Infrastructure',
  },
  firebase: {
    title: 'Serveur Central Sécurisé',
    description: "État de la liaison et synchronisation avec les données centrales de l'entreprise",
    category: 'Infrastructure',
  },
  config: {
    title: 'Configuration Système',
    description: 'Paramétrage global des modules opérationnels et fonctionnalités DG',
    category: 'Paramètres',
  },
  security: {
    title: 'Politique de Sécurité',
    description: "Règles d'authentification, durée des sessions et contrôle d'accès",
    category: 'Audit & Sécurité',
  },
};

const SYSTEM_MODULE_CARDS: Array<{
  id: ActiveView;
  pole: string;
  title: string;
  shortTitle: string;
  description: string;
  icon: typeof MessageSquare;
  variant: 'default' | 'primary' | 'success' | 'warning' | 'danger';
  badge?: string;
}> = [
  {
    id: 'users',
    pole: '01. Gouvernance, Personnel & Agences',
    title: 'Base de données utilisateurs',
    shortTitle: 'BDD Utilisateurs',
    description: 'Registre complet Cloud & Dexie, filtres multi-critères, édition et exports.',
    icon: Users,
    variant: 'primary',
  },
  {
    id: 'registrations',
    pole: '01. Gouvernance, Personnel & Agences',
    title: "Demandes d'inscription",
    shortTitle: 'Inscriptions',
    description: 'Valider les nouveaux comptes clients et abonnés en attente.',
    icon: UserCheck,
    variant: 'warning',
  },
  {
    id: 'dg_governance',
    pole: '01. Gouvernance, Personnel & Agences',
    title: 'Gouvernance du Directeur Général',
    shortTitle: 'Gouvernance DG',
    description: 'Nomination, suspension, remplacement et historique du DG.',
    icon: Shield,
    variant: 'warning',
    badge: 'DG',
  },
  {
    id: 'agencies',
    pole: '01. Gouvernance, Personnel & Agences',
    title: 'Base de données des agences',
    shortTitle: 'BDD Agences',
    description: 'Registre complet Cloud & Dexie, filtres multi-critères, statuts, édition et exports.',
    icon: Building2,
    variant: 'primary',
  },
  {
    id: 'financial_supervision',
    pole: '02. Supervision & Communication',
    title: 'Crédits Virtuels & Fonds Agents',
    shortTitle: 'Crédits & Fonds',
    description: 'Dotations, rapprochement SMS, inventaires, délégations DG et grand livre USD/CDF.',
    icon: Wallet,
    variant: 'primary',
    badge: 'USD/CDF',
  },
  {
    id: 'billetage',
    pole: '02. Supervision & Communication',
    title: 'Billetage & Contrôle de Caisse',
    shortTitle: 'Billetage',
    description: 'Comptage des coupures USD/CDF, sessions de caisse, écarts et validations.',
    icon: Coins,
    variant: 'primary',
    badge: 'USD/CDF',
  },
  {
    id: 'operations',
    pole: '02. Supervision & Communication',
    title: 'Opérations Réseau',
    shortTitle: 'Opérations',
    description: 'Supervision des dépôts, retraits, changes et missions.',
    icon: Share2,
    variant: 'primary',
  },
  {
    id: 'commandes',
    pole: '02. Supervision & Communication',
    title: 'Commandes & Réclamations Clients',
    shortTitle: 'Commandes',
    description: 'Supervision des demandes de transactions, réclamations et restitutions.',
    icon: ClipboardList,
    variant: 'primary',
  },
  {
    id: 'transfers',
    pole: '02. Supervision & Communication',
    title: 'Transferts Inter-Agences',
    shortTitle: 'Transferts',
    description: 'Suivi des ordres de transferts et validations entre agences.',
    icon: ArrowLeftRight,
    variant: 'primary',
  },
  {
    id: 'reports',
    pole: '02. Supervision & Communication',
    title: 'Rapports & Synthèses',
    shortTitle: 'Rapports',
    description: 'Centralisation des rapports et validations hiérarchiques.',
    icon: FileText,
    variant: 'success',
  },
  {
    id: 'chat',
    pole: '02. Supervision & Communication',
    title: 'Chat Interne & Notes Officielles',
    shortTitle: 'Chat & Notes',
    description: 'Messagerie multi-canaux et diffusion des notes de service.',
    icon: MessageSquare,
    variant: 'primary',
  },
  {
    id: 'audit',
    pole: '03. Sécurité, Audit & Infrastructure',
    title: "Journal d'audit système",
    shortTitle: 'Audit',
    description: "Traçabilité immuable des événements techniques et administratifs.",
    icon: ShieldCheck,
    variant: 'danger',
  },
  {
    id: 'security',
    pole: '03. Sécurité, Audit & Infrastructure',
    title: 'Politique de Sécurité',
    shortTitle: 'Sécurité',
    description: 'Sessions, double facteur et contrôle d’accès.',
    icon: Shield,
    variant: 'danger',
  },
  {
    id: 'connectivity',
    pole: '03. Sécurité, Audit & Infrastructure',
    title: 'Disponibilité & Stockage Local',
    shortTitle: 'Synchro',
    description: 'Stockage local autonome et file de synchronisation.',
    icon: Wifi,
    variant: 'success',
  },
  {
    id: 'firebase',
    pole: '03. Sécurité, Audit & Infrastructure',
    title: 'Liaison Serveur Central',
    shortTitle: 'Serveur',
    description: 'Supervision de la liaison centrale et des données distantes.',
    icon: Flame,
    variant: 'warning',
  },
  {
    id: 'internal_numbers',
    pole: '03. Sécurité, Audit & Infrastructure',
    title: 'Flotte Numéros & SMS',
    shortTitle: 'Flotte & SMS',
    description: 'Gestion des numéros internes et supervision SMS.',
    icon: Smartphone,
    variant: 'warning',
  },
  {
    id: 'config',
    pole: '03. Sécurité, Audit & Infrastructure',
    title: 'Configuration & Modules DG',
    shortTitle: 'Configuration',
    description: 'Activer ou masquer des modules pour la Direction Générale.',
    icon: Sliders,
    variant: 'default',
  },
];

export default function AdministrateurSystemeDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activeView, setActiveView] = useState<ActiveView>('overview');
  const [systemUsers, setSystemUsers] = useState<ManagedUser[]>([]);
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [openAnomaliesCount, setOpenAnomaliesCount] = useState(0);
  const [pendingTransfersCount, setPendingTransfersCount] = useState(0);
  const [pendingReportsCount, setPendingReportsCount] = useState(0);
  const [pendingCashValidationCount, setPendingCashValidationCount] = useState(0);
  const [usersRefreshTrigger, setUsersRefreshTrigger] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [moduleSearch, setModuleSearch] = useState('');
  const [viewMode, setViewMode] = useState<DashboardViewMode>('grid');

  // Modal DG
  const [showDgModal, setShowDgModal] = useState(false);
  const [dgName, setDgName] = useState('');
  const [dgEmail, setDgEmail] = useState('');
  const [dgPhone, setDgPhone] = useState('');
  const [dgPassword, setDgPassword] = useState('');
  const [showDgPassword, setShowDgPassword] = useState(false);
  const [isAppointingDg, setIsAppointingDg] = useState(false);

  // Modal Add User
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('administrateur_agence');
  const [newUserCategory, setNewUserCategory] = useState<UserCategory>('administrateur_agence');
  const [newUserFunction, setNewUserFunction] = useState<UserFunction>('guichetier');
  const [newUserRoleOption, setNewUserRoleOption] = useState<string>('administrateur_agence');
  const [customRoleActive, setCustomRoleActive] = useState(false);
  const [customRoleNote, setCustomRoleNote] = useState('');
  const [newUserAgencyId, setNewUserAgencyId] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [isCreatingUser, setIsCreatingUser] = useState(false);
  const [errorFeedback, setErrorFeedback] = useState<string | null>(null);

  // Modal Réconciliation UID hérité (non destructive)
  const [reconcileTarget, setReconcileTarget] = useState<ManagedUser | null>(null);
  const [reconcileRealUid, setReconcileRealUid] = useState('');
  const [isReconcilingUid, setIsReconcilingUid] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowDgModal(false);
        setShowAddUserModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const fetchUsers = async () => {
    try {
      const [list, agencyList, anomaliesList, transfersList, reportsList, cashSessionsList] = await Promise.all([
        getAllSystemUsers(),
        getAgencies(),
        db.financialAnomalies.toArray(),
        db.interAgencyTransfers.toArray(),
        db.reports.toArray(),
        db.cashSessions.toArray(),
      ]);
      setSystemUsers(list);
      setAgencies(agencyList);
      setOpenAnomaliesCount(anomaliesList.filter((a) => a.status !== 'cloturee').length);
      setPendingTransfersCount(
        transfersList.filter((t) => t.status === 'en_attente_validation').length
      );
      setPendingReportsCount(
        reportsList.filter(
          (r) => r.status === 'soumis' || r.status === 'en_examen' || r.status === 'retourne'
        ).length
      );
      setPendingCashValidationCount(
        cashSessionsList.filter(
          (s) => s.status === 'fermee_en_attente' || s.status === 'ecart_signale'
        ).length
      );
      setUsersRefreshTrigger((prev) => prev + 1);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void fetchUsers();
    const stopFinanceWatcher = startFinancialNotificationWatcher(user);
    return () => {
      stopFinanceWatcher();
    };
  }, [user?.uid]);

  const currentDg = useMemo(() => {
    return systemUsers.find(
      (u) => u.role === 'directeur_general' && u.status === 'active'
    );
  }, [systemUsers]);

  const handleAppointDg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !dgName.trim() || !dgEmail.trim()) return;
    setIsAppointingDg(true);
    setErrorFeedback(null);
    try {
      await appointDirectorGeneral(
        {
          displayName: dgName.trim(),
          email: dgEmail.trim(),
          phone: dgPhone.trim() || undefined,
          password: dgPassword,
        },
        { uid: user.uid, name: user.displayName, role: user.role },
        currentDg?.uid
      );
      setShowDgModal(false);
      setDgName('');
      setDgEmail('');
      setDgPhone('');
      setDgPassword('');
      setFeedback('Le Directeur Général a été nommé avec succès.');
      setTimeout(() => setFeedback(null), 3500);
      await fetchUsers();
    } catch (err) {
      setErrorFeedback(
        err instanceof Error ? err.message : 'Impossible de nommer le Directeur Général.'
      );
    } finally {
      setIsAppointingDg(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newUserName.trim() || !newUserEmail.trim()) return;
    setIsCreatingUser(true);
    setErrorFeedback(null);
    try {
      const created = await createAdministrativeUser(
        {
          displayName: newUserName.trim(),
          email: newUserEmail.trim(),
          phone: newUserPhone.trim() || undefined,
          role: newUserRole,
          category: newUserCategory,
          function: newUserRole === 'agent' ? newUserFunction : undefined,
          agencyId:
            newUserRole === 'directeur_general'
              ? null
              : newUserAgencyId.trim() || null,
          password: newUserPassword,
        },
        { uid: user.uid, name: user.displayName, role: user.role }
      );
      if (customRoleActive && customRoleNote.trim()) {
        await saveUserRecordChanges(
          created.uid,
          {
            notes: appendCustomPrecision(
              '',
              'Fonction / Précision attribuée',
              customRoleNote,
            ),
          },
          { uid: user.uid, name: user.displayName, role: user.role },
        ).catch(() => {});
      }
      setShowAddUserModal(false);
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPhone('');
      setNewUserPassword('');
      setCustomRoleActive(false);
      setCustomRoleNote('');
      setFeedback('Nouvel utilisateur créé avec succès.');
      setTimeout(() => setFeedback(null), 3500);
      await fetchUsers();
    } catch (err) {
      setErrorFeedback(
        err instanceof Error ? err.message : "Erreur lors de la création de l'utilisateur."
      );
    } finally {
      setIsCreatingUser(false);
    }
  };

  const handleReconcileLegacyUid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !reconcileTarget || !reconcileRealUid.trim()) return;
    setIsReconcilingUid(true);
    setErrorFeedback(null);
    try {
      await reconcileLegacyUserUid(
        reconcileTarget.uid,
        reconcileRealUid.trim(),
        { uid: user.uid, name: user.displayName, role: user.role }
      );
      setFeedback(
        `Profil « ${reconcileTarget.displayName} » réconcilié vers l'UID Firebase ${reconcileRealUid.trim()}.`
      );
      setReconcileTarget(null);
      setReconcileRealUid('');
      await fetchUsers();
      setTimeout(() => setFeedback(null), 4000);
    } catch (err) {
      setErrorFeedback(
        err instanceof Error ? err.message : "Erreur lors de la réconciliation d'UID."
      );
    } finally {
      setIsReconcilingUid(false);
    }
  };

  const handleSidebarNavigate = (item: string) => {
    if (item === 'profile') {
      navigate('/profil');
      return;
    }
    const map: Record<string, ActiveView> = {
      dashboard: 'overview',
      overview: 'overview',
      funds: 'financial_supervision',
      'financial-supervision': 'financial_supervision',
      financial_supervision: 'financial_supervision',
      operations: 'operations',
      transactions: 'operations',
      commandes: 'commandes',
      orders: 'commandes',
      'client-orders': 'commandes',
      transfers: 'transfers',
      treasury: 'billetage',
      billetage: 'billetage',
      reports: 'reports',
      chat: 'chat',
      internal_directory: 'internal_numbers',
      agencies: 'agencies',
      members: 'users',
      users: 'users',
      registrations: 'registrations',
      audit: 'audit',
      alerts: 'audit',
      incidents: 'audit',
      regulations: 'security',
      settings: 'config',
      connectivity: 'connectivity',
      firebase: 'firebase',
      security: 'security',
      dg_governance: 'dg_governance',
    };
    if (item in map) {
      setActiveView(map[item]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <AppLayout
      title="Administration Système — Ets AMANI"
      subtitle="Supervision technique, sécurité & gestion des comptes privilégiés"
      activeItem={
        activeView === 'overview'
          ? 'dashboard'
          : activeView === 'financial_supervision'
            ? 'funds'
            : activeView
      }
      onNavigate={handleSidebarNavigate}
      onNavigateToChat={() => {
        setActiveView('chat');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }}
    >
      <div className="space-y-4">
        {activeView === 'overview' ? (
          <div className="space-y-4">
            {feedback && (
              <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 p-3 text-xs font-semibold text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <p>{feedback}</p>
              </div>
            )}

            <UnifiedExecutiveOverview
              kicker="ADMINISTRATEUR SYSTÈME"
              titleLeadingSlot={<UserAvatar user={user} size="xs" showStatus isOnline />}
              title={`Bonjour, ${formatCompactUserName(user?.displayName, 16, 'Administrateur')}`}
              subtitle="Supervision technique, comptes privilégiés et infrastructure du réseau."
              isSearching={moduleSearch.trim() !== ''}
              topToolbar={
                <DashboardToolbar
                  embedded
                  viewMode={viewMode}
                  onViewModeChange={setViewMode}
                  searchValue={moduleSearch}
                  onSearchChange={setModuleSearch}
                  searchPlaceholder="Rechercher un module système..."
                >
                  <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowAddUserModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-2.5 py-1.5 text-[11px] font-bold text-white dark:text-[#0B192C] hover:opacity-95 transition whitespace-nowrap"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>Nouveau compte</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDgModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition whitespace-nowrap"
                    >
                      <Shield className="h-3.5 w-3.5" />
                      <span>{currentDg ? 'Remplacer DG' : 'Nommer DG'}</span>
                    </button>
                  </div>
                </DashboardToolbar>
              }
              topModulesSlot={(() => {
                const q = moduleSearch.trim().toLowerCase();
                const filteredModules = q
                  ? SYSTEM_MODULE_CARDS.filter(
                      (m) =>
                        m.title.toLowerCase().includes(q) ||
                        m.shortTitle.toLowerCase().includes(q) ||
                        m.description.toLowerCase().includes(q)
                    )
                  : SYSTEM_MODULE_CARDS;

                if (filteredModules.length === 0) {
                  return (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-8 text-center">
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Aucun module système ne correspond à votre recherche
                      </p>
                      <button
                        type="button"
                        onClick={() => setModuleSearch('')}
                        className="mt-3 rounded-lg bg-slate-900 dark:bg-[#C58B39] px-3 py-1.5 text-xs font-bold text-white dark:text-[#0B192C]"
                      >
                        Réinitialiser la recherche
                      </button>
                    </div>
                  );
                }

                const pendingRegistrationsCount = systemUsers.filter(
                  (u) => !u.isApproved && u.status !== 'rejected'
                ).length;

                const getSystemBadgeMeta = (
                  mod: (typeof SYSTEM_MODULE_CARDS)[number]
                ): { label: string; tone: DashboardBadgeTone } | undefined => {
                  if (mod.id === 'audit' && openAnomaliesCount > 0) {
                    return { label: `${openAnomaliesCount}`, tone: 'danger' };
                  }
                  if (mod.id === 'registrations' && pendingRegistrationsCount > 0) {
                    return { label: `${pendingRegistrationsCount}`, tone: 'warning' };
                  }
                  if (mod.id === 'transfers' && pendingTransfersCount > 0) {
                    return { label: `${pendingTransfersCount}`, tone: 'warning' };
                  }
                  if (mod.id === 'billetage' && pendingCashValidationCount > 0) {
                    return { label: `${pendingCashValidationCount}`, tone: 'warning' };
                  }
                  if (mod.id === 'reports' && pendingReportsCount > 0) {
                    return { label: `${pendingReportsCount}`, tone: 'warning' };
                  }
                  if (mod.id === 'users' && systemUsers.length > 0) {
                    return { label: `${systemUsers.length}`, tone: 'neutral' };
                  }
                  if (mod.id === 'agencies' && agencies.length > 0) {
                    return { label: `${agencies.length}`, tone: 'neutral' };
                  }
                  return mod.badge ? { label: mod.badge, tone: 'neutral' } : undefined;
                };

                return (
                  <DashboardModuleGrid
                    columns={4}
                    layout={viewMode === 'list' ? 'list' : 'grid'}
                  >
                    {filteredModules.map((item) => {
                      const badgeMeta = getSystemBadgeMeta(item);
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
                            setActiveView(item.id);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                        />
                      );
                    })}
                  </DashboardModuleGrid>
                );
              })()}
              onNewTransfer={() => {
                setActiveView('transfers');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onNewOperation={() => {
                setActiveView('operations');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onViewAgencies={() => {
                setActiveView('agencies');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onViewTransfers={() => {
                setActiveView('transfers');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onViewReports={() => {
                setActiveView('reports');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onViewOperations={() => {
                setActiveView('operations');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <WorkspaceNavigationHeader
              workspaceTitle="Console Système"
              activeModuleTitle={SYSTEM_VIEWS_META[activeView]?.title || activeView}
              category={SYSTEM_VIEWS_META[activeView]?.category}
              backLabel="Vue d'ensemble"
              onBack={() => setActiveView('overview')}
            />

            {/* VUE USERS — BASE DE DONNÉES UTILISATEURS */}
            {activeView === 'users' && (
              <div className="space-y-4">
                {errorFeedback && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 p-3 text-xs font-semibold text-red-800 dark:text-red-300">
                    <p>{errorFeedback}</p>
                    <button
                      type="button"
                      onClick={() => setErrorFeedback(null)}
                      className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
                <UserDatabaseModule
                  canEdit={true}
                  canCreateUser={true}
                  canAppointDg={true}
                  canReconcileLegacyUid={true}
                  currentDgUid={currentDg?.uid}
                  agencies={agencies}
                  refreshTrigger={usersRefreshTrigger}
                  onCreateUser={() => setShowAddUserModal(true)}
                  onAppointDg={() => setShowDgModal(true)}
                  onReconcileLegacyUid={(record) => {
                    setReconcileTarget({
                      uid: record.uid,
                      displayName: record.displayName,
                      email: record.email,
                      phone: record.phone,
                      photoURL: record.photoURL,
                      category: record.category,
                      role: record.role,
                      function: record.function,
                      agencyId: record.agencyId,
                      status: record.status,
                      isApproved: record.isApproved,
                      permissions: record.permissions,
                    });
                    setReconcileRealUid('');
                  }}
                  onUsersChanged={() => {
                    void getAllSystemUsers().then(setSystemUsers).catch(() => {});
                  }}
                />
              </div>
            )}

            {activeView === 'financial_supervision' && (
              <FinancialSupervisionModule
                mode="system_admin"
                onClose={() => setActiveView('overview')}
              />
            )}
            {activeView === 'billetage' && (
              <BilletageModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'operations' && (
              <OperationModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'commandes' && (
              <CommandesClientsModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'transfers' && (
              <TreasuryTransfersDebtsModule mode="transfers" onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'reports' && (
              <ReportsModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'chat' && (
              <ChatModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'internal_numbers' && (
              <InternalNumbersModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'dg_governance' && (
              <DirectorGeneralGovernanceModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'agencies' && (
              <AgenciesModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'registrations' && (
              <RegistrationRequestsModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'audit' && (
              <AuditModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'connectivity' && (
              <ConnectivityModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'firebase' && (
              <SystemFirebaseModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'config' && (
              <SystemConfigModule onClose={() => setActiveView('overview')} />
            )}
            {activeView === 'security' && (
              <SystemSecurityModule onClose={() => setActiveView('overview')} />
            )}
          </div>
        )}

        {/* Modal DG */}
        {showDgModal && (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowDgModal(false);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          >
            <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4 text-slate-900 dark:text-slate-100">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-bold">
                    Nomination du Directeur Général
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Le DG dispose des prérogatives de gestion globale du réseau Ets AMANI.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDgModal(false)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Fermer (Échap)"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleAppointDg} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nom & Prénom du DG *
                  </label>
                  <input
                    type="text"
                    required
                    value={dgName}
                    onChange={(e) => setDgName(e.target.value)}
                    placeholder="Ex: Jean-Paul AMANI"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-900 dark:text-white outline-none focus:border-slate-400"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Adresse Email professionnelle *
                  </label>
                  <input
                    type="email"
                    required
                    value={dgEmail}
                    onChange={(e) => setDgEmail(e.target.value)}
                    placeholder="dg@ets-amani.com"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-900 dark:text-white outline-none focus:border-slate-400"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Numéro de Téléphone
                  </label>
                  <input
                    type="tel"
                    value={dgPhone}
                    onChange={(e) => setDgPhone(e.target.value)}
                    placeholder="+243 970 000 001"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-900 dark:text-white outline-none focus:border-slate-400"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Mot de passe initial *
                  </label>
                  <div className="relative">
                    <input
                      type={showDgPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={dgPassword}
                      onChange={(e) => setDgPassword(e.target.value)}
                      placeholder="Minimum 6 caractères"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 py-2.5 pl-2.5 pr-10 font-mono text-slate-900 dark:text-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowDgPassword((prev) => !prev)}
                      aria-label={showDgPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                    >
                      {showDgPassword ? <EyeOff className="h-4 w-4 text-blue-600" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowDgModal(false)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={isAppointingDg}
                    className="rounded-lg bg-blue-600 px-4 py-2 font-bold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {isAppointingDg ? 'Nomination en cours...' : 'Confirmer la nomination'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal Créer Utilisateur */}
        {showAddUserModal && (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowAddUserModal(false);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          >
            <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4 text-slate-900 dark:text-slate-100 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-bold">Créer un Utilisateur</h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Attribution des rôles métier Ets AMANI.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddUserModal(false)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Fermer (Échap)"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <form onSubmit={handleCreateUser} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nom complet *
                  </label>
                  <input
                    type="text"
                    required
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    placeholder="Ex: David Kasongo"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-900 dark:text-white outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Email *
                    </label>
                    <input
                      type="email"
                      required
                      value={newUserEmail}
                      onChange={(e) => setNewUserEmail(e.target.value)}
                      placeholder="utilisateur@ets-amani.com"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-900 dark:text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Téléphone
                    </label>
                    <input
                      type="tel"
                      value={newUserPhone}
                      onChange={(e) => setNewUserPhone(e.target.value)}
                      placeholder="+243 970 000 000"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-900 dark:text-white outline-none"
                    />
                  </div>
                </div>
                <SelectWithOther
                  label="Rôle / Fonction"
                  required
                  helperText="Choisissez un profil ou cliquez sur + Autre pour préciser une fonction spécifique."
                  value={newUserRoleOption}
                  options={CREATE_USER_ROLE_OPTIONS}
                  onChange={(val) => {
                    setNewUserRoleOption(val);
                    if (val === 'directeur_general') {
                      setNewUserRole('directeur_general');
                      setNewUserCategory('direction');
                    } else if (val === 'administrateur_agence') {
                      setNewUserRole('administrateur_agence');
                      setNewUserCategory('administrateur_agence');
                    } else if (val.startsWith('agent:')) {
                      const fn = val.replace('agent:', '') as UserFunction;
                      setNewUserRole('agent');
                      setNewUserCategory('agent');
                      setNewUserFunction(fn);
                    } else if (val === 'agent') {
                      setNewUserRole('agent');
                      setNewUserCategory('agent');
                      setNewUserFunction('guichetier');
                    } else if (val === 'abonne') {
                      setNewUserRole('abonne');
                      setNewUserCategory('abonne');
                    } else if (val === 'client') {
                      setNewUserRole('client');
                      setNewUserCategory('client');
                    }
                  }}
                  mode="enum"
                  customActive={customRoleActive}
                  onCustomActiveChange={(active) => {
                    setCustomRoleActive(active);
                    if (active && newUserRole !== 'agent' && newUserRole !== 'administrateur_agence') {
                      setNewUserRole('agent');
                      setNewUserCategory('agent');
                      setNewUserFunction('guichetier');
                    }
                  }}
                  customValue={customRoleNote}
                  onCustomValueChange={setCustomRoleNote}
                  otherButtonLabel="Autre"
                  otherPlaceholder="Précisez la fonction ou spécialité (ex: Superviseur coffre, Coursier)..."
                />
                {newUserRole !== 'directeur_general' && (
                  <SelectWithOther
                    label="Agence de rattachement"
                    helperText="Choisissez une agence existante ou cliquez sur + Autre pour saisir un code/nom libre."
                    value={newUserAgencyId}
                    emptyOptionLabel="Aucune agence (Global)"
                    options={agencies.map((ag) => ({
                      value: ag.id,
                      label: `${ag.name} (${ag.id})`,
                    }))}
                    onChange={setNewUserAgencyId}
                    mode="free"
                    otherButtonLabel="Autre"
                    otherPlaceholder="Nom ou identifiant d'agence personnalisé..."
                  />
                )}
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Mot de passe initial *
                  </label>
                  <div className="relative">
                    <input
                      type={showNewUserPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={newUserPassword}
                      onChange={(e) => setNewUserPassword(e.target.value)}
                      placeholder="Minimum 6 caractères"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 py-2.5 pl-2.5 pr-10 font-mono text-slate-900 dark:text-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewUserPassword((prev) => !prev)}
                      aria-label={showNewUserPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                    >
                      {showNewUserPassword ? <EyeOff className="h-4 w-4 text-blue-600" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setShowAddUserModal(false)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={isCreatingUser}
                    className="rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-4 py-2 font-bold text-white dark:text-[#0B192C] hover:opacity-95 disabled:opacity-50"
                  >
                    {isCreatingUser ? 'Création...' : "Créer l'utilisateur"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
        {/* Modal Réconciliation UID hérité */}
        {reconcileTarget && (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setReconcileTarget(null);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          >
            <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4 text-slate-900 dark:text-slate-100">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-bold">Lier un profil hérité à Firebase Auth</h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Copie non destructive des rôles et agences vers le vrai UID Firebase Authentication.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReconcileTarget(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <form onSubmit={handleReconcileLegacyUid} className="space-y-3 text-xs">
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 p-3 space-y-1">
                  <p className="font-bold">{reconcileTarget.displayName}</p>
                  <p className="text-slate-500">{reconcileTarget.email || '—'}</p>
                  <p className="font-mono text-[11px] text-amber-700 dark:text-amber-300">
                    Ancien ID : {reconcileTarget.uid}
                  </p>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    UID réel dans Firebase Authentication *
                  </label>
                  <input
                    type="text"
                    required
                    value={reconcileRealUid}
                    onChange={(e) => setReconcileRealUid(e.target.value)}
                    placeholder="Ex: xYz91AbCdEf..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 font-mono text-slate-900 dark:text-white outline-none"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setReconcileTarget(null)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 font-semibold"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={isReconcilingUid}
                    className="rounded-lg bg-amber-600 px-4 py-2 font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    {isReconcilingUid ? 'Réconciliation...' : 'Migrer vers cet UID'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </AppLayout>
  );
}
