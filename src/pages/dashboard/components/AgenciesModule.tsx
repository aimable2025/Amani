import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  Database,
  Download,
  Edit3,
  Eye,
  FileJson,
  FileText,
  LayoutGrid,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Table2,
  Trash2,
  UserRound,
  Users,
  WalletCards,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import UserAvatar from '../../../components/common/UserAvatar';
import { db, type Billetage, type LocalAgencyRecord, type LocalReport } from '../../../lib/db';
import type { Operation } from '../../../types/operation';
import {
  createAgency,
  deleteAgency,
  updateAgency,
  type Agency,
} from '../../../services/AgencyService';
import {
  buildAgenciesCsvContent,
  buildAgenciesJsonContent,
  computeAgencyDatabaseStats,
  getAllLocalAgencies,
  subscribeToAgenciesDatabase,
  syncAgenciesFromFirestore,
  type AgencyStatus,
} from '../../../services/AgencyDatabaseService';
import { getAllSystemUsers, type ManagedUser } from '../../../services/SystemUserService';
import { SelectWithOther } from '../../../components/common/FormChoiceControls';
import { appendCustomPrecision } from '../../../utils/customFormChoices';

interface AgenciesModuleProps {
  onClose?: () => void;
}

function toAgencyViewModel(record: LocalAgencyRecord): Agency {
  return {
    id: record.id,
    name: record.name,
    code: record.code,
    city: record.city,
    country: record.country,
    address: record.address,
    phone: record.phone,
    email: record.email,
    observations: record.observations,
    managerId: record.managerId ?? null,
    managerName: record.managerName ?? null,
    vaultCapUSD: record.vaultCapUSD ?? null,
    vaultCapCDF: record.vaultCapCDF ?? null,
    operatingHours: record.operatingHours,
    securityTier: record.securityTier,
    status: record.status,
    syncStatus: record.syncStatus,
    lastSyncedAt: record.lastSyncedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export default function AgenciesModule({ onClose }: AgenciesModuleProps) {
  const { user } = useAuth();
  const [agencies, setAgencies] = useState<LocalAgencyRecord[]>([]);
  const [systemUsers, setSystemUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [dataSource, setDataSource] = useState<'firestore' | 'dexie_cache'>('dexie_cache');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  // Filters & view mode
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AgencyStatus>('all');
  const [cityFilter, setCityFilter] = useState<string>('all');
  const [managerFilter, setManagerFilter] = useState<'all' | 'assigned' | 'unassigned'>('all');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');

  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Supervision modal state
  const [selectedAgencyDetails, setSelectedAgencyDetails] = useState<Agency | null>(null);
  const [detailsTab, setDetailsTab] = useState<'personnel' | 'operations' | 'reports' | 'billetages'>('personnel');
  const [agencyOperations, setAgencyOperations] = useState<Operation[]>([]);
  const [agencyReports, setAgencyReports] = useState<LocalReport[]>([]);
  const [agencyBilletages, setAgencyBilletages] = useState<Billetage[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(false);

  // Form state (Create / Edit)
  const [showForm, setShowForm] = useState(false);
  const [editingAgencyId, setEditingAgencyId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('RD Congo');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [observations, setObservations] = useState('');
  const [managerId, setManagerId] = useState('');
  const [vaultCapUSD, setVaultCapUSD] = useState('');
  const [vaultCapCDF, setVaultCapCDF] = useState('');
  const [operatingHours, setOperatingHours] = useState('07h30 - 17h30');
  const [securityTier, setSecurityTier] = useState<'standard' | 'high_volume' | 'hub'>('standard');
  const [status, setStatus] = useState<AgencyStatus>('active');
  const [customStatusActive, setCustomStatusActive] = useState(false);
  const [customStatusNote, setCustomStatusNote] = useState('');
  const [customTierActive, setCustomTierActive] = useState(false);
  const [customTierNote, setCustomTierNote] = useState('');
  const [customManagerActive, setCustomManagerActive] = useState(false);
  const [customManagerName, setCustomManagerName] = useState('');

  // Delete confirmation state
  const [confirmDeleteAgency, setConfirmDeleteAgency] = useState<Agency | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadData = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    else setSyncing(true);
    setError(null);
    try {
      const [syncResult, usersList] = await Promise.all([
        syncAgenciesFromFirestore(),
        getAllSystemUsers(),
      ]);
      setAgencies(syncResult.agencies);
      setDataSource(syncResult.source);
      if (syncResult.syncedAt) setLastSyncedAt(syncResult.syncedAt);
      setSystemUsers(usersList);
    } catch (err) {
      console.error('[Ets AMANI] Erreur chargement de la base agences :', err);
      const localFallback = await getAllLocalAgencies().catch(() => []);
      setAgencies(localFallback);
      setDataSource('dexie_cache');
      setError('Synchronisation distante indisponible — affichage de la base locale.');
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(true);
    const unsubscribe = subscribeToAgenciesDatabase(
      (updatedAgencies) => {
        setAgencies(updatedAgencies);
        setDataSource('firestore');
        setLastSyncedAt(Date.now());
      },
      () => {
        setDataSource('dexie_cache');
      }
    );
    return () => {
      unsubscribe();
    };
  }, [loadData]);

  const agencyManagers = useMemo(() => {
    return systemUsers.filter(
      (u) =>
        (u.role === 'administrateur_agence' ||
          u.role === 'agent' ||
          u.role === 'directeur_general') &&
        u.status === 'active'
    );
  }, [systemUsers]);

  const agentCountsByAgency = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const u of systemUsers) {
      if (
        u.agencyId &&
        (u.role === 'agent' || u.role === 'administrateur_agence')
      ) {
        counts[u.agencyId] = (counts[u.agencyId] || 0) + 1;
      }
    }
    return counts;
  }, [systemUsers]);

  const stats = useMemo(() => computeAgencyDatabaseStats(agencies), [agencies]);

  const filteredAgencies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agencies.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (
        cityFilter !== 'all' &&
        (a.city || '').trim().toLowerCase() !== cityFilter.trim().toLowerCase()
      ) {
        return false;
      }
      if (managerFilter === 'assigned' && !a.managerId) return false;
      if (managerFilter === 'unassigned' && Boolean(a.managerId)) return false;

      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.code.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        (a.city || '').toLowerCase().includes(q) ||
        (a.country || '').toLowerCase().includes(q) ||
        (a.email || '').toLowerCase().includes(q) ||
        (a.phone || '').toLowerCase().includes(q) ||
        (a.managerName || '').toLowerCase().includes(q)
      );
    });
  }, [agencies, search, statusFilter, cityFilter, managerFilter]);

  const resetForm = () => {
    setEditingAgencyId(null);
    setName('');
    setCode('');
    setCity('');
    setCountry('RD Congo');
    setAddress('');
    setPhone('');
    setEmail('');
    setObservations('');
    setManagerId('');
    setVaultCapUSD('');
    setVaultCapCDF('');
    setOperatingHours('07h30 - 17h30');
    setSecurityTier('standard');
    setStatus('active');
    setCustomStatusActive(false);
    setCustomStatusNote('');
    setCustomTierActive(false);
    setCustomTierNote('');
    setCustomManagerActive(false);
    setCustomManagerName('');
    setShowForm(false);
  };

  const handleOpenCreate = () => {
    resetForm();
    setShowForm(true);
  };

  const handleOpenEdit = (agency: Agency) => {
    setEditingAgencyId(agency.id);
    setName(agency.name);
    setCode(agency.code || '');
    setCity(agency.city || '');
    setCountry(agency.country || 'RD Congo');
    setAddress(agency.address || '');
    setPhone(agency.phone || '');
    setEmail(agency.email || '');
    setObservations(agency.observations || '');
    setManagerId(agency.managerId || '');
    setVaultCapUSD(agency.vaultCapUSD != null ? String(agency.vaultCapUSD) : '');
    setVaultCapCDF(agency.vaultCapCDF != null ? String(agency.vaultCapCDF) : '');
    setOperatingHours(agency.operatingHours || '07h30 - 17h30');
    setSecurityTier(
      agency.securityTier === 'high_volume' || agency.securityTier === 'hub'
        ? agency.securityTier
        : 'standard'
    );
    setStatus(
      agency.status === 'inactive' || agency.status === 'suspended'
        ? agency.status
        : 'active'
    );
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError("Veuillez saisir le nom de l'agence (minimum 2 caractères).");
      return;
    }

    setSaving(true);
    setError(null);
    setFeedback(null);

    const selectedManager = agencyManagers.find((m) => m.uid === managerId);
    const actor = user
      ? { uid: user.uid, name: user.displayName, role: user.role }
      : undefined;

    const parsedCapUSD = vaultCapUSD.trim() ? Number(vaultCapUSD) : null;
    const parsedCapCDF = vaultCapCDF.trim() ? Number(vaultCapCDF) : null;

    let finalObservations = observations.trim();
    if (customStatusActive && customStatusNote.trim()) {
      finalObservations = appendCustomPrecision(finalObservations, 'Statut personnalisé', customStatusNote);
    }
    if (customTierActive && customTierNote.trim()) {
      finalObservations = appendCustomPrecision(finalObservations, 'Classification site', customTierNote);
    }
    if (customManagerActive && customManagerName.trim()) {
      finalObservations = appendCustomPrecision(finalObservations, 'Responsable désigné', customManagerName);
    }

    try {
      if (editingAgencyId) {
        await updateAgency(
          editingAgencyId,
          {
            name: name.trim(),
            code: code.trim().toUpperCase() || undefined,
            city: city.trim(),
            country: country.trim() || 'RDC',
            address: address.trim(),
            phone: phone.trim(),
            email: email.trim(),
            observations: finalObservations,
            managerId: selectedManager?.uid || null,
            managerName: selectedManager?.displayName || (customManagerActive && customManagerName.trim() ? customManagerName.trim() : null),
            vaultCapUSD: parsedCapUSD !== null && Number.isFinite(parsedCapUSD) ? parsedCapUSD : null,
            vaultCapCDF: parsedCapCDF !== null && Number.isFinite(parsedCapCDF) ? parsedCapCDF : null,
            operatingHours: operatingHours.trim() || '07h30 - 17h30',
            securityTier,
            status,
          },
          actor
        );
        setFeedback(`Agence « ${name.trim()} » mise à jour dans la base de données.`);
      } else {
        await createAgency({
          name: name.trim(),
          code: code.trim().toUpperCase() || undefined,
          city: city.trim(),
          country: country.trim() || 'RDC',
          address: address.trim(),
          phone: phone.trim(),
          email: email.trim(),
          observations: finalObservations,
          managerId: selectedManager?.uid || null,
          managerName: selectedManager?.displayName || (customManagerActive && customManagerName.trim() ? customManagerName.trim() : null),
          vaultCapUSD: parsedCapUSD !== null && Number.isFinite(parsedCapUSD) ? parsedCapUSD : null,
          vaultCapCDF: parsedCapCDF !== null && Number.isFinite(parsedCapCDF) ? parsedCapCDF : null,
          operatingHours: operatingHours.trim() || '07h30 - 17h30',
          securityTier,
          status,
          actor,
        });
        setFeedback(`Agence « ${name.trim()} » enregistrée dans la base de données.`);
      }
      resetForm();
      await loadData(false);
      setTimeout(() => setFeedback(null), 3500);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Impossible d'enregistrer l'agence."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteAgency) return;
    setDeletingId(confirmDeleteAgency.id);
    setError(null);
    const actor = user
      ? { uid: user.uid, name: user.displayName, role: user.role }
      : undefined;

    try {
      await deleteAgency(confirmDeleteAgency.id, actor);
      setFeedback(`Agence « ${confirmDeleteAgency.name} » supprimée.`);
      setConfirmDeleteAgency(null);
      await loadData(false);
      setTimeout(() => setFeedback(null), 3500);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Impossible de supprimer l'agence."
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleOpenDetails = async (agency: Agency) => {
    setSelectedAgencyDetails(agency);
    setDetailsTab('personnel');
    setLoadingDetails(true);
    try {
      const [ops, reps, bills] = await Promise.all([
        db.operations.where('agencyId').equals(agency.id).reverse().sortBy('createdAt').catch(() => []),
        db.reports.where('agencyId').equals(agency.id).reverse().sortBy('createdAt').catch(() => []),
        db.billetages.where('agencyId').equals(agency.id).reverse().sortBy('createdAt').catch(() => []),
      ]);
      setAgencyOperations(ops);
      setAgencyReports(reps);
      setAgencyBilletages(bills);
    } catch (e) {
      console.warn('Erreur chargement détails agence:', e);
    } finally {
      setLoadingDetails(false);
    }
  };

  const triggerDownload = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    const csv = buildAgenciesCsvContent(filteredAgencies, agentCountsByAgency);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload('\uFEFF' + csv, `ets-amani-agences-${stamp}.csv`, 'text/csv;charset=utf-8;');
    setFeedback(`${filteredAgencies.length} agence(s) exportée(s) en CSV.`);
    setTimeout(() => setFeedback(null), 3000);
  };

  const handleExportJson = () => {
    const json = buildAgenciesJsonContent(filteredAgencies, agentCountsByAgency);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(json, `ets-amani-agences-${stamp}.json`, 'application/json;charset=utf-8;');
    setFeedback(`${filteredAgencies.length} agence(s) exportée(s) en JSON.`);
    setTimeout(() => setFeedback(null), 3000);
  };

  const renderSyncBadge = (syncStatus?: LocalAgencyRecord['syncStatus']) => {
    if (syncStatus === 'pending' || syncStatus === 'local' || syncStatus === 'error') {
      return (
        <span className="inline-flex items-center gap-1 rounded bg-amber-100 dark:bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
          <CloudOff className="h-3 w-3" />
          {syncStatus === 'error' ? 'Erreur sync' : 'En attente'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
        <Cloud className="h-3 w-3" />
        Synchronisé
      </span>
    );
  };

  const renderStatusBadge = (rawStatus?: string) => {
    const isSuspended = rawStatus === 'suspended';
    const isInactive = rawStatus === 'inactive';
    return (
      <span
        className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase shrink-0 ${
          isSuspended
            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
            : isInactive
              ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
              : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
        }`}
      >
        {isSuspended ? 'Suspendue' : isInactive ? 'Inactive' : 'Active'}
      </span>
    );
  };

  return (
    <section className="space-y-5" aria-label="Base de données des agences">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold tracking-widest text-[#B45309] dark:text-amber-500 uppercase">
              BASE DE DONNÉES RÉSEAU
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                dataSource === 'firestore'
                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                  : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
              }`}
            >
              <Database className="h-3 w-3" />
              {dataSource === 'firestore' ? 'Firestore + Dexie' : 'Cache local Dexie'}
              {lastSyncedAt && (
                <span className="tabular-nums opacity-80">
                  • {new Date(lastSyncedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mt-1 tracking-tight">
            Base de Données Agences
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Registre unifié Cloud &amp; Dexie des succursales ETS AMANI, responsables et supervision opérationnelle.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOpenCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#13233D] dark:hover:bg-emerald-500 transition active:scale-95"
          >
            <Plus size={14} />
            <span>Nouvelle agence</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredAgencies.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition"
            title="Exporter CSV"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            disabled={filteredAgencies.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition"
            title="Exporter JSON"
          >
            <FileJson className="h-3.5 w-3.5" />
            <span>JSON</span>
          </button>
          <button
            type="button"
            onClick={() => void loadData(false)}
            disabled={loading || syncing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition"
            title="Synchroniser la base agences"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || syncing ? 'animate-spin' : ''}`} />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
              aria-label="Fermer"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-xs">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Total agences
          </p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">
            {stats.total}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
            {stats.totalCities} ville{stats.totalCities > 1 ? 's' : ''} couverte{stats.totalCities > 1 ? 's' : ''}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-xs">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Actives
          </p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400">
            {stats.active}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">Opérationnelles</p>
        </div>

        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-xs">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Suspendues / Inactives
          </p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-amber-600 dark:text-amber-400">
            {stats.suspended + stats.inactive}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
            {stats.suspended} susp. • {stats.inactive} inact.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-xs">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Sans responsable
          </p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">
            {stats.withoutManagerCount}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">À affecter</p>
        </div>

        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-xs col-span-2 sm:col-span-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Synchro Cloud
          </p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-slate-900 dark:text-white">
            {stats.syncedCount}/{stats.total}
          </p>
          <p className="mt-0.5 text-[11px] text-amber-600 dark:text-amber-400 tabular-nums">
            {stats.pendingSyncCount} en file locale
          </p>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 p-3.5 text-xs font-semibold text-red-700 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
          <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Modal Flottante : Création / Édition d'Agence */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="relative w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3 mb-4">
              <h2 className="text-base font-bold text-slate-900 dark:text-white mx-auto">
                {editingAgencyId ? "Modifier l'agence" : 'Nouvelle agence'}
              </h2>
              <button
                type="button"
                onClick={resetForm}
                className="absolute right-4 top-4 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nom <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: Agence Lubumbashi Centre"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900 outline-none focus:border-[#B45309] focus:ring-1 focus:ring-[#B45309] dark:border-slate-800 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Code unique <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="Ex: LUB-01"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono uppercase text-slate-900 outline-none focus:border-[#B45309] focus:ring-1 focus:ring-[#B45309] dark:border-slate-800 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <SelectWithOther
                  label="Statut"
                  value={status}
                  options={[
                    { value: 'active', label: 'Active' },
                    { value: 'suspended', label: 'Suspendue' },
                    { value: 'inactive', label: 'Inactive' },
                  ]}
                  onChange={(v) => setStatus(v as AgencyStatus)}
                  mode="enum"
                  customActive={customStatusActive}
                  onCustomActiveChange={setCustomStatusActive}
                  customValue={customStatusNote}
                  onCustomValueChange={setCustomStatusNote}
                  otherButtonLabel="Autre"
                  otherPlaceholder="Ex: En ouverture, Travaux, Audit..."
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Ville
                  </label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Ex: Lubumbashi"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900 outline-none focus:border-[#B45309] focus:ring-1 focus:ring-[#B45309] dark:border-slate-800 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Pays
                  </label>
                  <input
                    type="text"
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    placeholder="RD Congo"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900 outline-none focus:border-[#B45309] focus:ring-1 focus:ring-[#B45309] dark:border-slate-800 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Téléphone
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+243..."
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900 outline-none focus:border-[#B45309] focus:ring-1 focus:ring-[#B45309] dark:border-slate-800 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="agence@etsamani.com"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900 outline-none focus:border-[#B45309] focus:ring-1 focus:ring-[#B45309] dark:border-slate-800 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              <SelectWithOther
                label="Administrateur d'agence"
                helperText="Sélectionnez un responsable ou cliquez sur + Autre pour saisir un intérimaire / nom externe."
                value={managerId}
                emptyOptionLabel="Non attribué"
                options={agencyManagers.map((m) => ({
                  value: m.uid,
                  label: `${m.displayName} (${m.role})`,
                }))}
                onChange={setManagerId}
                mode="enum"
                customActive={customManagerActive}
                onCustomActiveChange={setCustomManagerActive}
                customValue={customManagerName}
                onCustomValueChange={setCustomManagerName}
                otherButtonLabel="Autre"
                otherPlaceholder="Nom complet du responsable intérimaire..."
              />

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Adresse
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Avenue, quartier, commune"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900 outline-none focus:border-[#B45309] focus:ring-1 focus:ring-[#B45309] dark:border-slate-800 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Plafond encaisse USD
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={vaultCapUSD}
                    onChange={(e) => setVaultCapUSD(e.target.value)}
                    placeholder="Ex: 25000"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 tabular-nums text-slate-900 outline-none focus:border-[#B45309] focus:ring-1 focus:ring-[#B45309] dark:border-slate-800 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Plafond encaisse CDF
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="10000"
                    value={vaultCapCDF}
                    onChange={(e) => setVaultCapCDF(e.target.value)}
                    placeholder="Ex: 50000000"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 tabular-nums text-slate-900 outline-none focus:border-[#B45309] focus:ring-1 focus:ring-[#B45309] dark:border-slate-800 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Horaires d'ouverture
                  </label>
                  <input
                    type="text"
                    value={operatingHours}
                    onChange={(e) => setOperatingHours(e.target.value)}
                    placeholder="07h30 - 17h30"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-slate-900 outline-none focus:border-[#B45309] focus:ring-1 focus:ring-[#B45309] dark:border-slate-800 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <SelectWithOther
                  label="Classification site"
                  value={securityTier}
                  options={[
                    { value: 'standard', label: 'Guichet Standard' },
                    { value: 'high_volume', label: 'Fort Volume' },
                    { value: 'hub', label: 'Agence Hub / Trésorerie' },
                  ]}
                  onChange={(v) =>
                    setSecurityTier(v as 'standard' | 'high_volume' | 'hub')
                  }
                  mode="enum"
                  customActive={customTierActive}
                  onCustomActiveChange={setCustomTierActive}
                  customValue={customTierNote}
                  onCustomValueChange={setCustomTierNote}
                  otherButtonLabel="Autre"
                  otherPlaceholder="Ex: Guichet mobile, Point relais, Kiosque..."
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Observations
                </label>
                <textarea
                  rows={2}
                  value={observations}
                  onChange={(e) => setObservations(e.target.value)}
                  placeholder="Notes complémentaires..."
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-slate-900 outline-none focus:border-[#B45309] focus:ring-1 focus:ring-[#B45309] dark:border-slate-800 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div className="pt-2 space-y-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full rounded-lg bg-[#0B192C] dark:bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500 transition active:scale-95 disabled:opacity-50"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin inline mr-1" />}
                  Enregistrer
                </button>
                <button
                  type="button"
                  onClick={resetForm}
                  className="w-full py-1.5 text-center text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white block"
                >
                  Annuler
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Barre de recherche, filtres multi-critères et sélecteur de vue */}
      <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher par nom, code, ID, ville, pays, téléphone, email ou responsable..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 py-2 pl-9 pr-4 text-xs text-slate-900 dark:text-white outline-none focus:border-[#B45309]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | AgencyStatus)}
              aria-label="Filtrer par statut"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-[#B45309]"
            >
              <option value="all">Tous les statuts</option>
              <option value="active">Actives</option>
              <option value="suspended">Suspendues</option>
              <option value="inactive">Inactives</option>
            </select>

            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              aria-label="Filtrer par ville"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-[#B45309]"
            >
              <option value="all">Toutes les villes</option>
              {stats.cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={managerFilter}
              onChange={(e) => setManagerFilter(e.target.value as 'all' | 'assigned' | 'unassigned')}
              aria-label="Filtrer par responsable"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-[#B45309]"
            >
              <option value="all">Tous responsables</option>
              <option value="assigned">Avec responsable</option>
              <option value="unassigned">Sans responsable</option>
            </select>

            <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  viewMode === 'cards'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Cartes</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  viewMode === 'table'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                <span>Tableau BDD</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="py-10 text-center text-slate-400">
          <Loader2 className="mx-auto h-6 w-6 animate-spin mb-2" />
          <p className="text-xs">Chargement de la base de données agences...</p>
        </div>
      ) : filteredAgencies.length === 0 ? (
        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-400 mb-3">
            <Building2 size={20} strokeWidth={1.7} />
          </div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Aucune agence correspondante
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Ajustez vos critères de filtrage ou créez une nouvelle agence.
          </p>
        </div>
      ) : viewMode === 'table' ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Code / ID</th>
                <th className="px-4 py-3">Agence</th>
                <th className="px-4 py-3">Localisation</th>
                <th className="px-4 py-3">Contact</th>
                <th className="px-4 py-3">Responsable</th>
                <th className="px-4 py-3 text-center">Effectif</th>
                <th className="px-4 py-3">Statut / Sync</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredAgencies.map((record) => {
                const agency = toAgencyViewModel(record);
                const personnelCount = agentCountsByAgency[agency.id] || 0;
                return (
                  <tr key={agency.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                    <td className="px-4 py-3 align-top">
                      <span className="inline-block rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-700 dark:text-slate-200">
                        {agency.code || '—'}
                      </span>
                      <p className="mt-1 font-mono text-[10px] text-slate-400 truncate max-w-[140px]">
                        {agency.id}
                      </p>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <p className="font-bold text-slate-900 dark:text-white">{agency.name}</p>
                      {agency.observations && (
                        <p className="mt-0.5 text-[11px] text-slate-400 truncate max-w-[200px]">
                          {agency.observations}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top text-slate-600 dark:text-slate-300">
                      <p className="font-medium">{agency.city || '—'}</p>
                      <p className="text-[11px] text-slate-400">
                        {agency.country || 'RDC'}
                        {agency.address ? ` • ${agency.address}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3 align-top text-slate-600 dark:text-slate-300">
                      <p className="tabular-nums">{agency.phone || '—'}</p>
                      <p className="text-[11px] text-slate-400 truncate max-w-[160px]">
                        {agency.email || '—'}
                      </p>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <span className="font-semibold text-slate-800 dark:text-slate-100">
                        {agency.managerName || 'Non assigné'}
                      </span>
                    </td>
                    <td className="px-4 py-3 align-top text-center tabular-nums font-bold text-slate-900 dark:text-white">
                      {personnelCount}
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="flex flex-col items-start gap-1">
                        {renderStatusBadge(agency.status)}
                        {renderSyncBadge(record.syncStatus)}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleOpenDetails(agency)}
                          className="rounded-lg bg-slate-900 dark:bg-emerald-600 p-1.5 text-white hover:bg-slate-800 dark:hover:bg-emerald-500"
                          title="Superviser"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(agency)}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                          title="Modifier"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === agency.id}
                          onClick={() => setConfirmDeleteAgency(agency)}
                          className="rounded-lg bg-red-50 dark:bg-red-950/50 p-1.5 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950 disabled:opacity-50"
                          title="Supprimer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredAgencies.map((record) => {
            const agency = toAgencyViewModel(record);
            const personnelCount = agentCountsByAgency[agency.id] || 0;
            const isSuspended = agency.status === 'suspended';
            const isInactive = agency.status === 'inactive';

            return (
              <div
                key={agency.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-sm transition hover:border-slate-300 dark:hover:border-slate-700"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 dark:bg-slate-800 text-white font-bold text-xs">
                        {agency.code ? agency.code.slice(0, 3) : 'AG'}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {agency.name}
                          </h3>
                          {agency.code && (
                            <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 dark:text-slate-300">
                              {agency.code}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 font-mono truncate">
                          ID : {agency.id}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {renderStatusBadge(agency.status)}
                      {renderSyncBadge(record.syncStatus)}
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">
                        {agency.city || 'Ville non spécifiée'}
                        {agency.country ? ` (${agency.country})` : ''}
                        {agency.address ? ` — ${agency.address}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Phone className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      <span className="truncate tabular-nums">
                        {agency.phone || 'Sans téléphone'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      {agency.managerName ? (
                        <UserAvatar
                          name={agency.managerName}
                          photoURL={
                            systemUsers.find((m) => m.uid === agency.managerId)?.photoURL
                          }
                          size="xs"
                        />
                      ) : (
                        <UserRound className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate">
                        Resp. : <strong className="text-slate-800 dark:text-slate-100">{agency.managerName || 'Non assigné'}</strong>
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Users className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      <span className="tabular-nums">
                        <strong className="text-slate-800 dark:text-slate-100">{personnelCount}</strong> membre{personnelCount > 1 ? 's' : ''}
                      </span>
                    </div>
                    {agency.email && (
                      <div className="col-span-2 flex items-center gap-1.5 min-w-0 text-[11px] text-slate-500 dark:text-slate-400">
                        <Mail className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{agency.email}</span>
                      </div>
                    )}
                    {(agency.vaultCapUSD != null || agency.vaultCapCDF != null || agency.operatingHours) && (
                      <div className="col-span-2 flex flex-wrap items-center gap-2 pt-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                        {agency.operatingHours && (
                          <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5">
                            {agency.operatingHours}
                          </span>
                        )}
                        {agency.vaultCapUSD != null && (
                          <span className="rounded bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 px-1.5 py-0.5">
                            Plafond: ${agency.vaultCapUSD.toLocaleString('fr-FR')}
                          </span>
                        )}
                        {agency.vaultCapCDF != null && (
                          <span className="rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 px-1.5 py-0.5">
                            {agency.vaultCapCDF.toLocaleString('fr-FR')} CDF
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {(isSuspended || isInactive || !agency.managerId || personnelCount === 0) && (
                    <div className="mt-3 flex items-center gap-1.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-2.5 py-1 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                      <span>
                        {isSuspended || isInactive
                          ? 'Agence non opérationnelle'
                          : !agency.managerId
                            ? "Aucun Administrateur d'Agence affecté"
                            : 'Aucun agent affecté'}
                      </span>
                    </div>
                  )}
                </div>

                <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-3">
                  <button
                    type="button"
                    onClick={() => void handleOpenDetails(agency)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 dark:hover:bg-emerald-500"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Superviser
                  </button>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleOpenEdit(agency)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Modifier
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === agency.id}
                      onClick={() => setConfirmDeleteAgency(agency)}
                      className="inline-flex items-center gap-1 rounded-lg bg-red-50 dark:bg-red-950/50 px-2.5 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Supprimer
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal de Supervision Approfondie de l'Agence */}
      {selectedAgencyDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-5">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 dark:bg-slate-800 font-bold text-white shadow-sm text-xs">
                  {selectedAgencyDetails.code ? selectedAgencyDetails.code.slice(0, 3) : 'AG'}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                      {selectedAgencyDetails.name}
                    </h3>
                    {selectedAgencyDetails.code && (
                      <span className="rounded bg-slate-200 dark:bg-slate-800 px-2 py-0.5 font-mono text-xs font-bold text-slate-700 dark:text-slate-200">
                        {selectedAgencyDetails.code}
                      </span>
                    )}
                    {renderStatusBadge(selectedAgencyDetails.status)}
                    {renderSyncBadge(selectedAgencyDetails.syncStatus)}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {selectedAgencyDetails.city || 'Ville non spécifiée'}
                    {selectedAgencyDetails.country ? ` (${selectedAgencyDetails.country})` : ''}
                    {selectedAgencyDetails.address ? ` • ${selectedAgencyDetails.address}` : ''}
                    {selectedAgencyDetails.phone ? ` • Tél : ${selectedAgencyDetails.phone}` : ''}
                    {selectedAgencyDetails.email ? ` • ${selectedAgencyDetails.email}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAgencyDetails(null)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Administrateur d'Agence & Métadonnées BDD */}
            <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
                <div className="flex items-center gap-3">
                  <UserAvatar
                    name={selectedAgencyDetails.managerName || 'Non assigné'}
                    photoURL={
                      systemUsers.find((u) => u.uid === selectedAgencyDetails.managerId)?.photoURL
                    }
                    size="sm"
                  />
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Responsable :
                      </span>
                      <span className="rounded-md bg-blue-100 dark:bg-blue-950/60 px-2 py-0.5 text-[11px] font-bold text-blue-800 dark:text-blue-300">
                        Administrateur d'Agence
                      </span>
                    </div>
                    <p className="font-bold text-sm text-slate-900 dark:text-white">
                      {selectedAgencyDetails.managerName || "Aucun administrateur d'agence assigné"}
                    </p>
                  </div>
                </div>

                {selectedAgencyDetails.managerId && (
                  <div className="text-right text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <p>
                      Email : {systemUsers.find((u) => u.uid === selectedAgencyDetails.managerId)?.email || '—'}
                    </p>
                    <p>
                      Tél : {systemUsers.find((u) => u.uid === selectedAgencyDetails.managerId)?.phone || '—'}
                    </p>
                  </div>
                )}
              </div>

              {(selectedAgencyDetails.observations ||
                typeof selectedAgencyDetails.updatedAt === 'number') && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 px-1">
                  <span>
                    {selectedAgencyDetails.observations
                      ? `Observations : ${selectedAgencyDetails.observations}`
                      : 'Aucune observation enregistrée.'}
                  </span>
                  {typeof selectedAgencyDetails.updatedAt === 'number' && (
                    <span className="tabular-nums">
                      Mise à jour : {new Date(selectedAgencyDetails.updatedAt).toLocaleString('fr-FR')}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Supervision Tabs */}
            <div className="flex overflow-x-auto scrollbar-none border-b border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950/50 px-5 pt-2">
              <button
                type="button"
                onClick={() => setDetailsTab('personnel')}
                className={`flex items-center gap-2 whitespace-nowrap shrink-0 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
                  detailsTab === 'personnel'
                    ? 'border-slate-900 dark:border-emerald-500 bg-white dark:bg-slate-900 text-slate-950 dark:text-white rounded-t-lg'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                <Users className="h-4 w-4" />
                <span className="tabular-nums">Agents rattachés ({systemUsers.filter((u) => u.agencyId === selectedAgencyDetails.id).length})</span>
              </button>
              <button
                type="button"
                onClick={() => setDetailsTab('operations')}
                className={`flex items-center gap-2 whitespace-nowrap shrink-0 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
                  detailsTab === 'operations'
                    ? 'border-slate-900 dark:border-emerald-500 bg-white dark:bg-slate-900 text-slate-950 dark:text-white rounded-t-lg'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                <CheckCircle2 className="h-4 w-4" />
                <span className="tabular-nums">Opérations ({agencyOperations.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setDetailsTab('reports')}
                className={`flex items-center gap-2 whitespace-nowrap shrink-0 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
                  detailsTab === 'reports'
                    ? 'border-slate-900 dark:border-emerald-500 bg-white dark:bg-slate-900 text-slate-950 dark:text-white rounded-t-lg'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                <FileText className="h-4 w-4" />
                <span className="tabular-nums">Rapports ({agencyReports.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setDetailsTab('billetages')}
                className={`flex items-center gap-2 whitespace-nowrap shrink-0 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
                  detailsTab === 'billetages'
                    ? 'border-slate-900 dark:border-emerald-500 bg-white dark:bg-slate-900 text-slate-950 dark:text-white rounded-t-lg'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                <WalletCards className="h-4 w-4" />
                <span className="tabular-nums">Billetages ({agencyBilletages.length})</span>
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-5">
              {loadingDetails ? (
                <div className="py-12 text-center text-slate-400">
                  <Loader2 className="mx-auto h-6 w-6 animate-spin mb-2" />
                  <p className="text-xs">Chargement des indicateurs de l'agence...</p>
                </div>
              ) : (
                <>
                  {/* Tab: Personnel */}
                  {detailsTab === 'personnel' && (
                    <div className="space-y-3">
                      {systemUsers.filter((u) => u.agencyId === selectedAgencyDetails.id).length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center text-slate-500 dark:text-slate-400">
                          <Users className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
                          <p className="mt-2 text-xs font-semibold">Aucun personnel rattaché à cette agence.</p>
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                          {systemUsers
                            .filter((u) => u.agencyId === selectedAgencyDetails.id)
                            .map((u) => (
                              <div key={u.uid} className="flex flex-wrap items-center justify-between gap-2 p-3.5">
                                <div className="flex items-center gap-3 min-w-0">
                                  <UserAvatar user={u} size="sm" />
                                  <div className="min-w-0">
                                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{u.displayName}</p>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">{u.email || u.phone || '—'}</p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                                    {u.role === 'administrateur_agence' ? "Administrateur d'Agence" : u.function || u.role}
                                  </span>
                                  <span
                                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                                      u.status === 'active'
                                        ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                        : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                    }`}
                                  >
                                    {u.status}
                                  </span>
                                </div>
                              </div>
                            ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tab: Operations */}
                  {detailsTab === 'operations' && (
                    <div className="space-y-3">
                      {agencyOperations.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center text-slate-500 dark:text-slate-400">
                          <CheckCircle2 className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
                          <p className="mt-2 text-xs font-semibold">Aucune opération enregistrée pour cette agence.</p>
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                          {agencyOperations.map((op) => (
                            <div key={op.id} className="flex items-center justify-between gap-2 p-3.5 text-xs">
                              <div className="min-w-0">
                                <p className="font-bold text-slate-900 dark:text-white truncate">{op.title || op.operationNumber}</p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">N° {op.operationNumber} • {new Date(op.createdAt).toLocaleDateString()}</p>
                              </div>
                              <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                                {op.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tab: Reports */}
                  {detailsTab === 'reports' && (
                    <div className="space-y-3">
                      {agencyReports.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center text-slate-500 dark:text-slate-400">
                          <FileText className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
                          <p className="mt-2 text-xs font-semibold">Aucun rapport produit par cette agence.</p>
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                          {agencyReports.map((rep) => (
                            <div key={rep.id} className="flex items-center justify-between gap-2 p-3.5 text-xs">
                              <div className="min-w-0">
                                <p className="font-bold text-slate-900 dark:text-white truncate">{rep.title}</p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">Réf : <span className="tabular-nums">{rep.reference}</span> • Auteur : {rep.createdByName}</p>
                              </div>
                              <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                                {rep.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tab: Billetages */}
                  {detailsTab === 'billetages' && (
                    <div className="space-y-3">
                      {agencyBilletages.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-8 text-center text-slate-500 dark:text-slate-400">
                          <WalletCards className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
                          <p className="mt-2 text-xs font-semibold">Aucun comptage de billetage enregistré pour cette agence.</p>
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                          {agencyBilletages.map((b) => (
                            <div key={b.id} className="flex items-center justify-between gap-2 p-3.5 text-xs">
                              <div>
                                <p className="font-bold text-slate-900 dark:text-white tabular-nums">
                                  {b.currency} {b.calculatedTotal.toLocaleString('fr-FR')}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {new Date(b.createdAt).toLocaleDateString()} • {b.type === 'business' ? 'Professionnel' : 'Personnel'}
                                </p>
                              </div>
                              <span
                                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase shrink-0 ${
                                  b.status === 'validated'
                                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {b.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex justify-end border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-5 py-3">
              <button
                type="button"
                onClick={() => setSelectedAgencyDetails(null)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de confirmation de suppression */}
      {confirmDeleteAgency && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Supprimer l'agence « {confirmDeleteAgency.name} » ?
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Cette action retirera l'agence (<span className="font-mono">{confirmDeleteAgency.id}</span>) de la base de données du réseau Ets AMANI.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteAgency(null)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={deletingId === confirmDeleteAgency.id}
                onClick={() => void handleConfirmDelete()}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingId === confirmDeleteAgency.id ? 'Suppression...' : 'Confirmer la suppression'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
