import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  Database,
  Download,
  Edit3,
  FileJson,
  HardDrive,
  Link2,
  RefreshCw,
  Save,
  Search,
  Shield,
  ShieldAlert,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import UserAvatar from '../../../components/common/UserAvatar';
import { useAuth } from '../../../contexts/AuthContext';
import type { LocalUserRecord } from '../../../lib/db';
import { getAgencies, type Agency } from '../../../services/AgencyService';
import {
  buildUsersCsvContent,
  buildUsersJsonContent,
  computeUserDatabaseStats,
  getAllLocalUsers,
  isLegacyUidFormat,
  isProtectedSystemAdmin,
  saveUserRecordChanges,
  subscribeToUsersDatabase,
  syncUsersFromFirestore,
} from '../../../services/UserDatabaseService';
import type { AccountStatus, UserFunction, UserRole } from '../../../types/auth';
import { SelectWithOther } from '../../../components/common/FormChoiceControls';
import { appendCustomPrecision } from '../../../utils/customFormChoices';

export interface UserDatabaseModuleProps {
  canEdit?: boolean;
  canCreateUser?: boolean;
  canAppointDg?: boolean;
  canReconcileLegacyUid?: boolean;
  currentDgUid?: string | null;
  agencies?: Agency[];
  refreshTrigger?: number;
  onCreateUser?: () => void;
  onAppointDg?: () => void;
  onReconcileLegacyUid?: (user: LocalUserRecord) => void;
  onUsersChanged?: () => void;
  onClose?: () => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  administrateur_systeme: 'Administrateur Système',
  directeur_general: 'Directeur Général',
  administrateur_agence: 'Admin Agence',
  agent: 'Agent',
  abonne: 'Abonné',
  client: 'Client',
};

const STATUS_LABELS: Record<AccountStatus, string> = {
  active: 'Actif',
  approved: 'Approuvé',
  pending: 'En attente',
  suspended: 'Suspendu',
  disabled: 'Désactivé',
  rejected: 'Rejeté',
};

const FUNCTION_OPTIONS: Array<{ value: UserFunction; label: string }> = [
  { value: 'guichetier', label: 'Guichetier / Caissier' },
  { value: 'comptable', label: 'Comptable' },
  { value: 'comptabilite', label: 'Comptabilité' },
  { value: 'caisse', label: 'Caisse' },
  { value: 'agent_change', label: 'Agent de Change (USD/CDF)' },
  { value: 'agent_virtuel', label: 'Agent Virtuel' },
  { value: 'agent_vodae', label: 'Agent Vodacom / M-Pesa' },
  { value: 'agent_operateur_mobile', label: 'Agent Opérateur Mobile' },
  { value: 'agent_terrain', label: 'Agent de Terrain' },
  { value: 'chauffeur', label: 'Chauffeur' },
  { value: 'cleaner', label: "Agent d'Entretien" },
];

type DbQuickFilter = 'all' | 'legacy_uid' | 'pending_sync';

function formatTimestamp(ms?: number): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString('fr-FR', {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  } catch {
    return '—';
  }
}

function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export default function UserDatabaseModule({
  canEdit = true,
  canCreateUser = false,
  canAppointDg = false,
  canReconcileLegacyUid = false,
  currentDgUid,
  agencies: agenciesProp,
  refreshTrigger = 0,
  onCreateUser,
  onAppointDg,
  onReconcileLegacyUid,
  onUsersChanged,
}: UserDatabaseModuleProps) {
  const { user: currentActor } = useAuth();
  const [records, setRecords] = useState<LocalUserRecord[]>([]);
  const [agencies, setAgencies] = useState<Agency[]>(agenciesProp || []);
  const [loading, setLoading] = useState(true);
  const [dataSource, setDataSource] = useState<'firestore' | 'dexie_cache'>('dexie_cache');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  // Filtres multi-critères
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'all'>('all');
  const [agencyFilter, setAgencyFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<AccountStatus | 'all'>('all');
  const [dbFilter, setDbFilter] = useState<DbQuickFilter>('all');

  // Notifications / erreurs
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Dossier inspecté / modifié
  const [selectedUser, setSelectedUser] = useState<LocalUserRecord | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('client');
  const [editFunction, setEditFunction] = useState<UserFunction | ''>('');
  const [editAgencyId, setEditAgencyId] = useState('');
  const [editStatus, setEditStatus] = useState<AccountStatus>('active');
  const [editNotes, setEditNotes] = useState('');
  const [customStatusActive, setCustomStatusActive] = useState(false);
  const [customStatusReason, setCustomStatusReason] = useState('');
  const [customFunctionActive, setCustomFunctionActive] = useState(false);
  const [customFunctionLabel, setCustomFunctionLabel] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const loadDatabase = useCallback(async () => {
    setLoading(true);
    try {
      const [syncResult, agencyList] = await Promise.all([
        syncUsersFromFirestore(),
        agenciesProp ? Promise.resolve(agenciesProp) : getAgencies(),
      ]);
      setRecords(syncResult.users);
      setDataSource(syncResult.source);
      setLastSyncedAt(syncResult.syncedAt);
      setAgencies(agencyList);
    } catch {
      const cached = await getAllLocalUsers().catch(() => []);
      setRecords(cached);
      setDataSource('dexie_cache');
    } finally {
      setLoading(false);
    }
  }, [agenciesProp]);

  useEffect(() => {
    if (agenciesProp) {
      setAgencies(agenciesProp);
    }
  }, [agenciesProp]);

  useEffect(() => {
    void loadDatabase();
  }, [loadDatabase, refreshTrigger]);

  useEffect(() => {
    const unsubscribe = subscribeToUsersDatabase(
      (updatedUsers) => {
        setRecords(updatedUsers);
        setDataSource('firestore');
        setLastSyncedAt(Date.now());
      },
      () => {
        // Garde le cache Dexie en silence si la souscription temps réel est indisponible
      }
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedUser(null);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, []);

  const agencyMap = useMemo(
    () => new Map(agencies.map((ag) => [ag.id, ag])),
    [agencies]
  );

  const stats = useMemo(() => computeUserDatabaseStats(records), [records]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;

      if (agencyFilter !== 'all') {
        if (agencyFilter === 'unassigned') {
          if (u.agencyId) return false;
        } else if (u.agencyId !== agencyFilter) {
          return false;
        }
      }

      if (statusFilter !== 'all') {
        if (statusFilter === 'active') {
          if (u.status !== 'active' && u.status !== 'approved') return false;
        } else if (u.status !== statusFilter) {
          return false;
        }
      }

      if (dbFilter === 'legacy_uid' && !isLegacyUidFormat(u.uid)) return false;
      if (
        dbFilter === 'pending_sync' &&
        u.syncStatus !== 'pending' &&
        u.syncStatus !== 'local' &&
        u.syncStatus !== 'error'
      ) {
        return false;
      }

      if (!q) return true;
      const agencyName = u.agencyId ? agencyMap.get(u.agencyId)?.name || '' : '';
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.phone || u.phoneNumber || '').toLowerCase().includes(q) ||
        (u.commune || '').toLowerCase().includes(q) ||
        (u.profession || '').toLowerCase().includes(q) ||
        (u.agencyId || '').toLowerCase().includes(q) ||
        agencyName.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
      );
    });
  }, [records, search, roleFilter, agencyFilter, statusFilter, dbFilter, agencyMap]);

  const hasActiveFilters =
    search.trim().length > 0 ||
    roleFilter !== 'all' ||
    agencyFilter !== 'all' ||
    statusFilter !== 'all' ||
    dbFilter !== 'all';

  const resetFilters = () => {
    setSearch('');
    setRoleFilter('all');
    setAgencyFilter('all');
    setStatusFilter('all');
    setDbFilter('all');
  };

  const openInspector = (record: LocalUserRecord) => {
    setSelectedUser(record);
    setEditDisplayName(record.displayName);
    setEditPhone(record.phone || record.phoneNumber || '');
    setEditRole(record.role);
    setEditFunction(record.function || '');
    setEditAgencyId(record.agencyId || '');
    setEditStatus(record.status);
    setEditNotes(record.notes || '');
    setErrorMsg(null);
  };

  const handleQuickStatusChange = async (
    target: LocalUserRecord,
    nextStatus: AccountStatus
  ) => {
    if (!currentActor || !canEdit) return;
    setErrorMsg(null);
    setFeedback(null);
    try {
      const updated = await saveUserRecordChanges(
        target.uid,
        {
          status: nextStatus,
          isApproved: nextStatus === 'active' || nextStatus === 'approved',
        },
        {
          uid: currentActor.uid,
          name: currentActor.displayName,
          role: currentActor.role,
        }
      );
      setRecords((prev) =>
        prev.map((item) => (item.uid === updated.uid ? updated : item))
      );
      setFeedback(
        `Statut de « ${updated.displayName} » mis à jour vers « ${STATUS_LABELS[updated.status] || updated.status} ».`
      );
      setTimeout(() => setFeedback(null), 3500);
      onUsersChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Impossible de modifier le statut de ce compte.'
      );
    }
  };

  const handleSaveInspector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser || !currentActor || !canEdit) return;
    setIsSavingEdit(true);
    setErrorMsg(null);
    setFeedback(null);

    try {
      let mergedNotes = editNotes.trim();
      if (customStatusActive && customStatusReason.trim()) {
        mergedNotes = appendCustomPrecision(mergedNotes, 'Précision statut', customStatusReason);
      }
      if (editRole === 'agent' && customFunctionActive && customFunctionLabel.trim()) {
        mergedNotes = appendCustomPrecision(mergedNotes, 'Fonction personnalisée', customFunctionLabel);
      }

      const protectedAdmin = isProtectedSystemAdmin(selectedUser);
      const updates: Partial<LocalUserRecord> = {
        displayName: editDisplayName.trim(),
        phone: editPhone.trim() || null,
        notes: mergedNotes,
      };

      if (!protectedAdmin) {
        updates.role = editRole;
        updates.status = editStatus;
        updates.isApproved = editStatus === 'active' || editStatus === 'approved';
        updates.agencyId =
          editRole === 'directeur_general'
            ? null
            : editAgencyId.trim() || null;
        if (editRole === 'agent') {
          updates.function = (editFunction || 'guichetier') as UserFunction;
        }
      }

      const saved = await saveUserRecordChanges(selectedUser.uid, updates, {
        uid: currentActor.uid,
        name: currentActor.displayName,
        role: currentActor.role,
      });

      setRecords((prev) =>
        prev.map((item) => (item.uid === saved.uid ? saved : item))
      );
      setSelectedUser(saved);
      setFeedback(
        saved.syncStatus === 'pending'
          ? `Modifications enregistrées localement dans Dexie pour « ${saved.displayName} » (synchronisation en attente).`
          : `Dossier « ${saved.displayName} » synchronisé dans Cloud Firestore et Dexie.`
      );
      setTimeout(() => setFeedback(null), 4000);
      onUsersChanged?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Erreur lors de l'enregistrement du dossier utilisateur."
      );
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleExportCsv = () => {
    const csv = `\uFEFF${buildUsersCsvContent(filteredRecords, agencies)}`;
    const dateSlug = new Date().toISOString().slice(0, 10);
    triggerFileDownload(
      `ets-amani-utilisateurs-${dateSlug}.csv`,
      csv,
      'text/csv;charset=utf-8;'
    );
    setFeedback(`Export CSV généré (${filteredRecords.length} comptes).`);
    setTimeout(() => setFeedback(null), 3000);
  };

  const handleExportJson = () => {
    const json = buildUsersJsonContent(filteredRecords);
    const dateSlug = new Date().toISOString().slice(0, 10);
    triggerFileDownload(
      `ets-amani-utilisateurs-${dateSlug}.json`,
      json,
      'application/json;charset=utf-8;'
    );
    setFeedback(`Export JSON généré (${filteredRecords.length} comptes).`);
    setTimeout(() => setFeedback(null), 3000);
  };

  const blockedCount = stats.suspended + stats.disabled + stats.rejected;

  return (
    <div className="space-y-4">
      {/* En-tête & actions principales */}
      <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-slate-100 dark:border-slate-800 pb-3.5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Database className="h-4 w-4 text-[#C58B39]" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Base de données utilisateurs
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                  dataSource === 'firestore'
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                }`}
              >
                {dataSource === 'firestore' ? (
                  <>
                    <Cloud className="h-3 w-3" />
                    Firestore + Dexie
                  </>
                ) : (
                  <>
                    <HardDrive className="h-3 w-3" />
                    Cache Dexie
                  </>
                )}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {stats.total} compte(s) indexé(s) ·{' '}
              {lastSyncedAt
                ? `Dernière synchro : ${formatTimestamp(lastSyncedAt)}`
                : 'Stockage local hors-ligne actif'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadDatabase()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Actualiser
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredRecords.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              disabled={filteredRecords.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
            >
              <FileJson className="h-3.5 w-3.5" />
              JSON
            </button>
            {canAppointDg && onAppointDg && (
              <button
                type="button"
                onClick={onAppointDg}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 px-3 py-1.5 text-xs font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100"
              >
                <Shield className="h-3.5 w-3.5" />
                {currentDgUid ? 'Remplacer DG' : 'Nommer DG'}
              </button>
            )}
            {canCreateUser && onCreateUser && (
              <button
                type="button"
                onClick={onCreateUser}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3.5 py-1.5 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-95"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Nouveau compte
              </button>
            )}
          </div>
        </div>

        {/* Bandeau KPIs BDD Utilisateurs */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Total comptes
            </p>
            <p className="mt-1 text-lg font-black tabular-nums text-slate-900 dark:text-white">
              {stats.total}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
              {stats.byRole.agent} agents · {stats.byRole.client + stats.byRole.abonne} clients/abonnés
            </p>
          </div>

          <div className="rounded-lg border border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Comptes actifs
            </p>
            <p className="mt-1 text-lg font-black tabular-nums text-emerald-900 dark:text-emerald-200">
              {stats.active}
            </p>
            <p className="text-[10px] text-emerald-700/80 dark:text-emerald-400/80 tabular-nums">
              {stats.byRole.administrateur_agence} admin(s) d&apos;agence
            </p>
          </div>

          <div className="rounded-lg border border-amber-200/70 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
              Attente / Bloqués
            </p>
            <p className="mt-1 text-lg font-black tabular-nums text-amber-900 dark:text-amber-200">
              {stats.pending + blockedCount}
            </p>
            <p className="text-[10px] text-amber-700/80 dark:text-amber-400/80 tabular-nums">
              {stats.pending} en attente · {blockedCount} bloqués
            </p>
          </div>

          <div className="rounded-lg border border-blue-200/70 dark:border-blue-900/50 bg-blue-50/50 dark:bg-blue-950/20 p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
              Synchro Cloud
            </p>
            <p className="mt-1 text-lg font-black tabular-nums text-blue-900 dark:text-blue-200">
              {stats.syncedCount}
            </p>
            <p className="text-[10px] text-blue-700/80 dark:text-blue-400/80 tabular-nums">
              {stats.pendingSyncCount} en file / local
            </p>
          </div>

          <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 col-span-2 sm:col-span-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              UID hérités
            </p>
            <p className="mt-1 text-lg font-black tabular-nums text-slate-900 dark:text-white">
              {stats.legacyUnlinkedCount}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
              {stats.multiAgencyCount} multi-agences
            </p>
          </div>
        </div>

        {/* Barre de recherche & filtres */}
        <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
          <div className="relative md:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nom, email, téléphone, UID, commune..."
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 pl-9 pr-3 text-xs text-slate-900 dark:text-white outline-none focus:bg-white dark:focus:bg-slate-800"
            />
          </div>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as UserRole | 'all')}
            aria-label="Filtrer par rôle"
            className="h-9 md:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
          >
            <option value="all">Tous les rôles</option>
            <option value="administrateur_systeme">Administrateur Système</option>
            <option value="directeur_general">Directeur Général</option>
            <option value="administrateur_agence">Admin Agence</option>
            <option value="agent">Agent</option>
            <option value="abonne">Abonné</option>
            <option value="client">Client</option>
          </select>

          <select
            value={agencyFilter}
            onChange={(e) => setAgencyFilter(e.target.value)}
            aria-label="Filtrer par agence"
            className="h-9 md:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
          >
            <option value="all">Toutes les agences</option>
            <option value="unassigned">Globale / Sans agence</option>
            {agencies.map((ag) => (
              <option key={ag.id} value={ag.id}>
                {ag.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as AccountStatus | 'all')}
            aria-label="Filtrer par statut"
            className="h-9 md:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
          >
            <option value="all">Tous les statuts</option>
            <option value="active">Actifs / Approuvés</option>
            <option value="pending">En attente</option>
            <option value="suspended">Suspendus</option>
            <option value="disabled">Désactivés</option>
            <option value="rejected">Rejetés</option>
          </select>

          <select
            value={dbFilter}
            onChange={(e) => setDbFilter(e.target.value as DbQuickFilter)}
            aria-label="Filtrer par état de synchronisation"
            className="h-9 md:col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
          >
            <option value="all">Toute la base</option>
            <option value="legacy_uid">UID hérités à lier</option>
            <option value="pending_sync">Synchro en attente</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="tabular-nums">
            Affichage : <strong className="text-slate-800 dark:text-slate-200">{filteredRecords.length}</strong> / {records.length} comptes
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="font-semibold text-[#C58B39] hover:underline"
            >
              Réinitialiser les filtres
            </button>
          )}
        </div>

        {feedback && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/50 p-3 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <p>{feedback}</p>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="rounded p-0.5 hover:bg-emerald-100 dark:hover:bg-emerald-900"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 p-3 text-xs font-semibold text-red-800 dark:text-red-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <p>{errorMsg}</p>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Tableau de la base utilisateurs */}
        {filteredRecords.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-10 text-center space-y-2">
            <Users className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
              {loading
                ? 'Chargement de la base de données utilisateurs...'
                : 'Aucun compte ne correspond aux critères sélectionnés.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-lg bg-slate-900 dark:bg-[#C58B39] px-3 py-1.5 text-xs font-bold text-white dark:text-[#0B192C]"
              >
                Afficher tous les comptes
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 font-bold uppercase text-slate-500 dark:text-slate-400 text-[10px]">
                <tr>
                  <th className="p-2.5">Identité &amp; UID</th>
                  <th className="p-2.5">Rôle, Fonction &amp; Agence</th>
                  <th className="p-2.5">Statut &amp; Synchro</th>
                  <th className="p-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRecords.map((u) => {
                  const legacyUnlinked = isLegacyUidFormat(u.uid);
                  const protectedAdmin = isProtectedSystemAdmin(u);
                  const agencyName = u.agencyId
                    ? agencyMap.get(u.agencyId)?.name || u.agencyId
                    : 'Globale';

                  return (
                    <tr
                      key={u.uid}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="p-2.5">
                        <div className="flex items-center gap-2.5">
                          <UserAvatar
                            name={u.displayName}
                            photoURL={u.photoURL}
                            email={u.email}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="font-bold text-slate-900 dark:text-white truncate">
                                {u.displayName}
                              </p>
                              {protectedAdmin && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-slate-900 dark:bg-slate-700 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                                  <ShieldAlert className="h-2.5 w-2.5 text-amber-400" />
                                  Protégé
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {u.email || '—'}
                              {u.phone || u.phoneNumber
                                ? ` · ${u.phone || u.phoneNumber}`
                                : ''}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1">
                              <span className="font-mono text-[10px] text-slate-400 truncate max-w-[190px]">
                                {u.uid}
                              </span>
                              {legacyUnlinked && (
                                <span className="rounded bg-amber-100 dark:bg-amber-950/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                                  UID local hérité
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="p-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="inline-block rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700 dark:text-slate-300">
                            {ROLE_LABELS[u.role] || u.role}
                          </span>
                          {u.function && (
                            <span className="inline-block rounded bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 text-[10px] font-bold uppercase text-blue-700 dark:text-blue-300">
                              {u.function.replace(/_/g, ' ')}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                          Agence : <strong className="text-slate-700 dark:text-slate-200">{agencyName}</strong>
                          {u.mobilityScope === 'multi_agency' && ' · Multi-agences'}
                        </p>
                      </td>

                      <td className="p-2.5">
                        <div className="flex flex-col items-start gap-1">
                          <span
                            className={`inline-block rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                              u.status === 'active' || u.status === 'approved'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                                : u.status === 'disabled' || u.status === 'rejected'
                                  ? 'bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300'
                                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                            }`}
                          >
                            {STATUS_LABELS[u.status] || u.status}
                          </span>
                          <span
                            className={`text-[10px] font-semibold ${
                              u.syncStatus === 'synced'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : u.syncStatus === 'error'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {u.syncStatus === 'synced'
                              ? 'Synchronisé'
                              : u.syncStatus === 'pending'
                                ? 'Synchro en attente'
                                : u.syncStatus === 'local'
                                  ? 'Local Dexie'
                                  : 'Erreur synchro'}
                          </span>
                        </div>
                      </td>

                      <td className="p-2.5 text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openInspector(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                          >
                            <Edit3 className="h-3 w-3" />
                            {canEdit ? 'Fiche / Éditer' : 'Consulter'}
                          </button>

                          {canReconcileLegacyUid &&
                            legacyUnlinked &&
                            onReconcileLegacyUid && (
                              <button
                                type="button"
                                onClick={() => onReconcileLegacyUid(u)}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100"
                              >
                                <Link2 className="h-3 w-3" />
                                Lier UID Firebase
                              </button>
                            )}

                          {canEdit && !protectedAdmin && (
                            <>
                              {u.status === 'active' || u.status === 'approved' ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleQuickStatusChange(u, 'disabled')
                                  }
                                  className="rounded-lg border border-red-200 dark:border-red-800 px-2.5 py-1 text-[11px] font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                                >
                                  Désactiver
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleQuickStatusChange(u, 'active')
                                  }
                                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  Activer
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal Fiche complète & Édition Utilisateur */}
      {selectedUser && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedUser(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4 text-slate-900 dark:text-slate-100 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-3 min-w-0">
                <UserAvatar
                  name={selectedUser.displayName}
                  photoURL={selectedUser.photoURL}
                  email={selectedUser.email}
                  size="md"
                />
                <div className="min-w-0">
                  <h3 className="text-base font-bold truncate">
                    {selectedUser.displayName}
                  </h3>
                  <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    UID : {selectedUser.uid}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Créé le {formatTimestamp(selectedUser.createdAt)} · Mis à jour le{' '}
                    {formatTimestamp(selectedUser.updatedAt)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                aria-label="Fermer la fiche"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* État civil & dossier KYC (lecture) */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="font-bold uppercase tracking-wider text-[10px] text-slate-500 dark:text-slate-400">
                  Identité civile &amp; métadonnées enregistrées
                </h4>
                <span className="text-[10px] font-semibold text-slate-500">
                  Synchro : {selectedUser.syncStatus}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
                <div>
                  <span className="text-slate-400">Email :</span>{' '}
                  <span className="font-semibold">{selectedUser.email || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-400">Nom / Post-nom / Prénom :</span>{' '}
                  <span className="font-semibold">
                    {[
                      selectedUser.lastName,
                      selectedUser.postName,
                      selectedUser.firstName,
                    ]
                      .filter(Boolean)
                      .join(' ') || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400">Sexe &amp; Naissance :</span>{' '}
                  <span className="font-semibold">
                    {selectedUser.gender || '—'} ·{' '}
                    {selectedUser.placeOfBirth || '—'}{' '}
                    {selectedUser.dateOfBirth ? `(${selectedUser.dateOfBirth})` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400">Profession &amp; Nationalité :</span>{' '}
                  <span className="font-semibold">
                    {selectedUser.profession || '—'} ·{' '}
                    {selectedUser.nationality || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400">Adresse :</span>{' '}
                  <span className="font-semibold">
                    {[
                      selectedUser.avenue,
                      selectedUser.neighborhood,
                      selectedUser.commune,
                      selectedUser.province,
                    ]
                      .filter(Boolean)
                      .join(', ') || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400">Pièce d&apos;identité :</span>{' '}
                  <span className="font-semibold">
                    {selectedUser.identityDocument || '—'}
                  </span>
                </div>
                {selectedUser.migratedFromLegacyUid && (
                  <div className="sm:col-span-2">
                    <span className="text-slate-400">Migré depuis UID :</span>{' '}
                    <span className="font-mono font-semibold">
                      {selectedUser.migratedFromLegacyUid}
                    </span>
                  </div>
                )}
              </div>

              {selectedUser.permissions.length > 0 && (
                <div className="pt-1 border-t border-slate-200/70 dark:border-slate-800">
                  <span className="text-[10px] font-bold uppercase text-slate-400">
                    Permissions ({selectedUser.permissions.length}) :
                  </span>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {selectedUser.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-300"
                      >
                        {perm}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Formulaire d'édition */}
            <form onSubmit={handleSaveInspector} className="space-y-3 text-xs">
              {isProtectedSystemAdmin(selectedUser) && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 p-2.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  Compte Administrateur Système protégé : le rôle et le statut actif ne peuvent pas être rétrogradés ou désactivés.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nom complet *
                  </label>
                  <input
                    type="text"
                    required
                    disabled={!canEdit}
                    value={editDisplayName}
                    onChange={(e) => setEditDisplayName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-900 dark:text-white outline-none disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Téléphone
                  </label>
                  <input
                    type="tel"
                    disabled={!canEdit}
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    placeholder="+243 ..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-900 dark:text-white outline-none disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Rôle
                  </label>
                  <select
                    disabled={!canEdit || isProtectedSystemAdmin(selectedUser)}
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as UserRole)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-900 dark:text-white outline-none disabled:opacity-60"
                  >
                    {isProtectedSystemAdmin(selectedUser) && (
                      <option value="administrateur_systeme">
                        Administrateur Système
                      </option>
                    )}
                    <option value="directeur_general">Directeur Général</option>
                    <option value="administrateur_agence">Admin Agence</option>
                    <option value="agent">Agent</option>
                    <option value="abonne">Abonné</option>
                    <option value="client">Client</option>
                  </select>
                </div>

                <SelectWithOther
                  label="Statut du compte"
                  disabled={!canEdit || isProtectedSystemAdmin(selectedUser)}
                  value={editStatus}
                  options={[
                    { value: 'active', label: 'Actif' },
                    { value: 'approved', label: 'Approuvé' },
                    { value: 'pending', label: 'En attente' },
                    { value: 'suspended', label: 'Suspendu' },
                    { value: 'disabled', label: 'Désactivé' },
                    { value: 'rejected', label: 'Rejeté' },
                  ]}
                  onChange={(v) => setEditStatus(v as AccountStatus)}
                  mode="enum"
                  customActive={customStatusActive}
                  onCustomActiveChange={setCustomStatusActive}
                  customValue={customStatusReason}
                  onCustomValueChange={setCustomStatusReason}
                  otherButtonLabel="Autre"
                  otherPlaceholder="Préciser un motif ou statut particulier (ex: Congé, Mission)..."
                />

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Agence
                  </label>
                  <select
                    disabled={
                      !canEdit ||
                      isProtectedSystemAdmin(selectedUser) ||
                      editRole === 'directeur_general'
                    }
                    value={editRole === 'directeur_general' ? '' : editAgencyId}
                    onChange={(e) => setEditAgencyId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-900 dark:text-white outline-none disabled:opacity-60"
                  >
                    <option value="">Aucune agence (Globale)</option>
                    {agencies.map((ag) => (
                      <option key={ag.id} value={ag.id}>
                        {ag.name} ({ag.id})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {editRole === 'agent' && (
                <SelectWithOther
                  label="Fonction / Service principal"
                  helperText="Choisissez une fonction prédéfinie ou cliquez sur + Autre pour préciser une spécialité."
                  disabled={!canEdit}
                  value={editFunction}
                  emptyOptionLabel="Non défini"
                  options={FUNCTION_OPTIONS}
                  onChange={(v) => setEditFunction(v as UserFunction)}
                  mode="enum"
                  customActive={customFunctionActive}
                  onCustomActiveChange={setCustomFunctionActive}
                  customValue={customFunctionLabel}
                  onCustomValueChange={setCustomFunctionLabel}
                  otherButtonLabel="Autre"
                  otherPlaceholder="Ex: Contrôleur coffre, Chargé recouvrement..."
                />
              )}

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Notes administratives
                </label>
                <textarea
                  rows={2}
                  disabled={!canEdit}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Observations internes sur le dossier..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-slate-900 dark:text-white outline-none disabled:opacity-60"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setSelectedUser(null)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Fermer
                </button>
                {canEdit && (
                  <button
                    type="submit"
                    disabled={isSavingEdit}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-4 py-2 font-bold text-white dark:text-[#0B192C] hover:opacity-95 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {isSavingEdit ? 'Enregistrement...' : 'Enregistrer en base'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
