import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock3,
  Eye,
  FileCheck2,
  Lock,
  RefreshCw,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { hasOperationPermission } from '../../../services/OperationPermissionService';
import {
  computeUnifiedOperationStats,
  getServiceCategoryLabel,
  getUnifiedOperationsDataset,
  getWorkflowStateLabel,
} from '../../../services/ServiceOperationWorkflowService';
import { OperationWorkflowStepper } from '../../../components/common/InternalControlStepper';
import ActorBadge from '../../../components/common/ActorBadge';
import AgentTransactionsPanel from '../../../components/dashboard/AgentTransactionsPanel';
import type {
  Operation,
  ServiceOperationCategory,
  ServiceWorkflowState,
} from '../../../types/operation';
import {
  CONTROL_SEVERITY_STYLES,
  evaluateOperationControlState,
} from '../../../utils/internalControlVisuals';

interface TransactionsQuickViewModuleProps {
  onOpenOperations?: (initialCategory?: ServiceOperationCategory) => void;
  onOpenCommandes?: () => void;
  onClose?: () => void;
}

function getWorkflowBadgeClasses(op: Operation): string {
  const { severity } = evaluateOperationControlState(op);
  return `border ${CONTROL_SEVERITY_STYLES[severity].badge}`;
}

export default function TransactionsQuickViewModule({
  onOpenOperations,
  onOpenCommandes,
  onClose,
}: TransactionsQuickViewModuleProps) {
  const { user } = useAuth();
  const canViewTransactions = hasOperationPermission(user, 'op.view_transactions');
  const canViewStats = hasOperationPermission(user, 'op.view_stats');

  const [activeSection, setActiveSection] = useState<'agent_tx' | 'ops_flow'>('agent_tx');
  const [operations, setOperations] = useState<Operation[]>([]);
  const [loading, setLoading] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<ServiceOperationCategory | 'all'>('all');
  const [stateFilter, setStateFilter] = useState<ServiceWorkflowState | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOp, setSelectedOp] = useState<Operation | null>(null);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const list = await getUnifiedOperationsDataset(user);
      setOperations(list);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return operations.filter((op) => {
      if (categoryFilter !== 'all' && (op.serviceCategory || 'mission_interne') !== categoryFilter) {
        return false;
      }
      if (stateFilter !== 'all' && op.workflowState !== stateFilter) {
        return false;
      }
      if (!q) return true;
      return (
        op.operationNumber.toLowerCase().includes(q) ||
        op.title.toLowerCase().includes(q) ||
        (op.requestedByName || '').toLowerCase().includes(q) ||
        (op.executedByName || '').toLowerCase().includes(q) ||
        (op.operatorName || '').toLowerCase().includes(q) ||
        (op.accountNumber || '').toLowerCase().includes(q) ||
        (op.externalOperatorRef || '').toLowerCase().includes(q)
      );
    });
  }, [operations, categoryFilter, stateFilter, searchQuery]);

  const stats = useMemo(() => computeUnifiedOperationStats(operations), [operations]);

  return (
    <div className="space-y-4">
      {/* Sélecteur de vue : Transactions directes vs Flux Opérations unifié */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5">
        <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800 p-0.5 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setActiveSection('agent_tx')}
            className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 transition ${
              activeSection === 'agent_tx'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Transactions (Dépôt / Retrait / Virtuel)
          </button>
          {(canViewTransactions || canViewStats) && (
            <button
              type="button"
              onClick={() => setActiveSection('ops_flow')}
              className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 transition ${
                activeSection === 'ops_flow'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Flux Opérations &amp; Statistiques
            </button>
          )}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800"
            aria-label="Fermer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {activeSection === 'agent_tx' ? (
        <AgentTransactionsPanel onOpenCommandes={onOpenCommandes} />
      ) : !canViewTransactions && !canViewStats ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
          <Lock className="mx-auto h-8 w-8 text-slate-400 mb-3" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Accès Transactions &amp; Statistiques restreint
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Votre profil ne dispose pas encore des permissions « Consulter les transactions » ou « Consulter les statistiques ». Contactez votre Administrateur d’Agence ou la Direction Générale.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
      {/* En-tête unifié */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
            FLUX OPÉRATIONS UNIFIÉ · ZÉRO DUPLICATION
          </p>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
            Transactions &amp; Statistiques Opérationnelles
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Lecture directe de la base unique du Module Opérations ({operations.length} enregistrement(s))
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
          {onOpenOperations && (
            <button
              type="button"
              onClick={() => onOpenOperations()}
              className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3 py-2 sm:py-1.5 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-95 transition whitespace-nowrap"
            >
              Ouvrir Module Opérations
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800"
              aria-label="Fermer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Statistiques (op.view_stats) */}
      {canViewStats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <span>Volume USD traité</span>
              <Wallet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <p className="mt-1.5 text-lg sm:text-xl font-black tabular-nums text-slate-900 dark:text-white">
              {stats.totalVolumeUSD.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $
            </p>
            <p className="mt-0.5 text-[11px] tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
              Commissions : {stats.totalCommissionUSD.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} $
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <span>Volume CDF traité</span>
              <BarChart3 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            </div>
            <p className="mt-1.5 text-lg sm:text-xl font-black tabular-nums text-slate-900 dark:text-white">
              {stats.totalVolumeCDF.toLocaleString('fr-FR')} FC
            </p>
            <p className="mt-0.5 text-[11px] tabular-nums text-blue-700 dark:text-blue-400 font-semibold">
              Commissions : {stats.totalCommissionCDF.toLocaleString('fr-FR')} FC
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <span>Réussies / Clôturées</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <p className="mt-1.5 text-lg sm:text-xl font-black tabular-nums text-slate-900 dark:text-white">
              {stats.closedCount + stats.executedCount}
              <span className="text-xs font-semibold text-slate-400 ml-1">/ {stats.totalCount}</span>
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Rapprochées : <strong className="tabular-nums text-slate-700 dark:text-slate-200">{stats.reconciledCount}</strong>
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <span>En attente &amp; Litiges</span>
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            </div>
            <p className="mt-1.5 text-lg sm:text-xl font-black tabular-nums text-slate-900 dark:text-white">
              {stats.pendingCount}
              <span className="text-xs font-semibold text-rose-600 dark:text-rose-400 ml-2">
                {stats.disputeCount} litige(s)
              </span>
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Dépôts {stats.byCategory.depot_physique} · Retraits {stats.byCategory.retrait_physique} · Change{' '}
              {stats.byCategory.change_virtuel +
                stats.byCategory.achat_virtuel +
                stats.byCategory.vente_virtuelle +
                stats.byCategory.change_cash}
              {stats.totalProfitCDF !== 0 && (
                <span className="ml-1.5 font-mono font-bold text-emerald-700 dark:text-emerald-400">
                  · Marge : {stats.totalProfitCDF.toLocaleString('fr-FR')} CDF
                </span>
              )}
            </p>
          </div>
        </div>
      )}

      {/* Liste unifiée des transactions (op.view_transactions) */}
      {canViewTransactions && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0">
              {(
                [
                  { id: 'all', label: 'Toutes' },
                  { id: 'depot_physique', label: 'Dépôt physique' },
                  { id: 'retrait_physique', label: 'Retrait physique' },
                  { id: 'change_virtuel', label: 'Change virtuel' },
                  { id: 'achat_virtuel', label: 'Achat virtuel' },
                  { id: 'vente_virtuelle', label: 'Vente virtuelle' },
                  { id: 'change_cash', label: 'Change Cash' },
                ] as Array<{ id: ServiceOperationCategory | 'all'; label: string }>
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={`whitespace-nowrap shrink-0 min-h-[42px] sm:min-h-0 rounded-lg px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs font-semibold transition ${
                    categoryFilter === cat.id
                      ? 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C]'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:w-56">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="N°, client, agent, réseau..."
                  className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-8 pr-3 py-2 sm:py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none"
                />
              </div>
              <select
                value={stateFilter}
                onChange={(e) => setStateFilter(e.target.value as ServiceWorkflowState | 'all')}
                className="min-h-[42px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
              >
                <option value="all">Tous états</option>
                <option value="en_attente">En attente</option>
                <option value="recu_et_compte">Reçu &amp; compté</option>
                <option value="executee">Exécutée</option>
                <option value="remise_confirmee">Remise confirmée</option>
                <option value="cloturee">Clôturée</option>
                <option value="en_litige">En litige</option>
                <option value="annulee">Annulée</option>
              </select>
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="py-10 text-center">
              <Clock3 className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600 mb-2" />
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Aucune transaction trouvée pour ces critères.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.slice(0, 60).map((op) => (
                <div
                  key={op.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                        {op.operationNumber}
                      </span>
                      <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        {getServiceCategoryLabel(op.serviceCategory)}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${getWorkflowBadgeClasses(
                          op,
                        )}`}
                      >
                        {op.workflowState
                          ? getWorkflowStateLabel(op.workflowState)
                          : op.status}
                      </span>
                      {op.bordereauNumber && (
                        <span className="rounded bg-[#0B192C]/10 dark:bg-[#C58B39]/15 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-[#0B192C] dark:text-[#E5B46A]">
                          {op.bordereauNumber}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 font-semibold text-slate-800 dark:text-slate-100">
                      {op.title}
                    </p>
                    <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <ActorBadge
                        uid={op.requestedByUid || op.createdBy}
                        name={op.requestedByName || op.createdByName}
                        prefixLabel="Demandeur :"
                        size="xxs"
                        maxNameLength={16}
                        className="text-slate-700 dark:text-slate-200"
                      />
                      {op.executedByName && (
                        <ActorBadge
                          uid={op.executedByUid}
                          name={op.executedByName}
                          prefixLabel="• Exécuté par :"
                          size="xxs"
                          maxNameLength={16}
                          className="text-slate-700 dark:text-slate-200"
                        />
                      )}
                      {op.operatorName && (
                        <span>• Réseau : <strong>{op.operatorName}</strong></span>
                      )}
                      <span>• Agence : <strong>{op.agencyName}</strong></span>
                    </div>
                    <OperationWorkflowStepper operation={op} currentUser={user} compact />
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                    <div className="text-right tabular-nums">
                      <p className="font-black text-sm text-slate-900 dark:text-white">
                        {(op.amountSent ?? op.amount ?? 0).toLocaleString('fr-FR')}{' '}
                        {op.sentCurrency ?? op.currency ?? 'USD'}
                      </p>
                      {(op.commissionAmount ?? 0) > 0 && (
                        <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                          Com. {(op.commissionAmount || 0).toLocaleString('fr-FR')}{' '}
                          {op.commissionCurrency || op.sentCurrency || op.currency}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedOp(op)}
                        className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 sm:px-2.5 sm:py-1 text-xs sm:text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Eye className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                        Traçabilité
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Modal détail de traçabilité de bout en bout */}
      {selectedOp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-start justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <p className="text-[11px] font-mono font-bold text-[#0B192C] dark:text-[#C58B39]">
                  {selectedOp.operationNumber}
                </p>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {selectedOp.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOp(null)}
                className="flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Fermer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <OperationWorkflowStepper operation={selectedOp} currentUser={user} />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">Demandeur</p>
                <ActorBadge
                  uid={selectedOp.requestedByUid || selectedOp.createdBy}
                  name={selectedOp.requestedByName || selectedOp.createdByName || '—'}
                  size="xs"
                  maxNameLength={20}
                  fallbackLabel="—"
                  className="text-slate-900 dark:text-white"
                />
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">Réceptionnaire cash</p>
                {selectedOp.receivedByName ? (
                  <ActorBadge
                    uid={selectedOp.receivedByUid}
                    name={selectedOp.receivedByName}
                    size="xs"
                    maxNameLength={20}
                    className="text-slate-900 dark:text-white"
                  />
                ) : (
                  <strong className="text-slate-500 dark:text-slate-400">—</strong>
                )}
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">Compteur</p>
                {selectedOp.countedByName ? (
                  <ActorBadge
                    uid={selectedOp.countedByUid}
                    name={selectedOp.countedByName}
                    size="xs"
                    maxNameLength={20}
                    className="text-slate-900 dark:text-white"
                  />
                ) : (
                  <strong className="text-slate-500 dark:text-slate-400">—</strong>
                )}
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">Exécuteur transaction</p>
                {selectedOp.executedByName ? (
                  <ActorBadge
                    uid={selectedOp.executedByUid}
                    name={selectedOp.executedByName}
                    size="xs"
                    maxNameLength={20}
                    className="text-slate-900 dark:text-white"
                  />
                ) : (
                  <strong className="text-slate-500 dark:text-slate-400">—</strong>
                )}
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                <p className="text-[10px] font-bold uppercase text-slate-400 mb-1">Remettant fonds</p>
                {selectedOp.handedOverByName ? (
                  <ActorBadge
                    uid={selectedOp.handedOverByUid}
                    name={selectedOp.handedOverByName}
                    size="xs"
                    maxNameLength={20}
                    className="text-slate-900 dark:text-white"
                  />
                ) : (
                  <strong className="text-slate-500 dark:text-slate-400">—</strong>
                )}
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                <span className="text-slate-500">Réseau / Compte :</span>{' '}
                <strong className="text-slate-900 dark:text-white">
                  {selectedOp.operatorName || '—'} {selectedOp.accountNumber ? `(${selectedOp.accountNumber})` : ''}
                </strong>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 tabular-nums">
                <span className="text-slate-500">Envoyé / Reçu :</span>{' '}
                <strong className="text-slate-900 dark:text-white">
                  {(selectedOp.amountSent ?? selectedOp.amount ?? 0).toLocaleString('fr-FR')}{' '}
                  {selectedOp.sentCurrency ?? selectedOp.currency} →{' '}
                  {(selectedOp.amountReceived ?? selectedOp.amountSent ?? selectedOp.amount ?? 0).toLocaleString('fr-FR')}{' '}
                  {selectedOp.receivedCurrency ?? selectedOp.sentCurrency ?? selectedOp.currency}
                </strong>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 tabular-nums">
                <span className="text-slate-500">Preuve &amp; Bordereau :</span>{' '}
                <strong className="text-slate-900 dark:text-white">
                  {selectedOp.proofReference || 'Aucune réf.'} {selectedOp.bordereauNumber ? `· ${selectedOp.bordereauNumber}` : ''}
                </strong>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-slate-800/70 px-3 py-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" />
                Remise confirmée : {selectedOp.fundsHandedOverConfirmed ? 'OUI' : 'NON'} · Réussie :{' '}
                {selectedOp.executionSucceeded ? 'OUI' : 'EN ATTENTE / NON'}
              </span>
              <span className="tabular-nums text-[11px] text-slate-500">
                {new Date(selectedOp.createdAt).toLocaleString('fr-FR')}
              </span>
            </div>

            <div className="flex justify-end gap-2">
              {onOpenOperations && (
                <button
                  type="button"
                  onClick={() => {
                    const cat = selectedOp.serviceCategory;
                    setSelectedOp(null);
                    onOpenOperations(cat);
                  }}
                  className="min-h-[42px] sm:min-h-0 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-4 py-2 text-xs font-bold text-white dark:text-[#0B192C]"
                >
                  Gérer dans Opérations
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedOp(null)}
                className="min-h-[42px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200"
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
  );
}
