import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Loader2,
  RefreshCw,
  Search,
  Send,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import ActorBadge from '../common/ActorBadge';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/db';
import { getAgencies, type Agency } from '../../services/AgencyService';
import {
  formatMoney,
  isGlobalFinancialSupervisor,
} from '../../services/FinancialLedgerService';
import {
  approveReplenishmentRequest,
  markReplenishmentInProgress,
  rejectReplenishmentRequest,
  serveReplenishmentRequest,
} from '../../services/ReplenishmentService';
import {
  REPLENISHMENT_STATUS_LABELS,
  REPLENISHMENT_TYPE_LABELS,
  type ReplenishmentRequest,
  type ReplenishmentStatus,
} from '../../types/financialSupervision';

interface ReplenishmentOrdersPanelProps {
  /** Si fourni, affiche la liste fournie par le parent ; sinon charge depuis Dexie. */
  requests?: ReplenishmentRequest[];
  agencies?: Agency[];
  agencyFilter?: string;
  onUpdated?: () => void | Promise<void>;
  onNotify?: (type: 'success' | 'error', text: string) => void;
}

const STATUS_FILTERS: Array<{ id: 'all' | ReplenishmentStatus; label: string }> = [
  { id: 'all', label: 'Toutes' },
  { id: 'en_attente', label: 'En attente' },
  { id: 'en_examen', label: 'En cours' },
  { id: 'approuvee', label: 'Approuvées' },
  { id: 'servie', label: 'Servies' },
  { id: 'rejetee', label: 'Rejetées' },
  { id: 'annulee', label: 'Annulées' },
];

function getStatusTextClass(status: ReplenishmentStatus): string {
  switch (status) {
    case 'servie':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'approuvee':
      return 'text-blue-700 dark:text-blue-400';
    case 'rejetee':
    case 'annulee':
      return 'text-rose-700 dark:text-rose-400';
    default:
      return 'text-amber-700 dark:text-amber-400';
  }
}

export default function ReplenishmentOrdersPanel({
  requests: externalRequests,
  agencies: externalAgencies,
  agencyFilter = 'ALL',
  onUpdated,
  onNotify,
}: ReplenishmentOrdersPanelProps) {
  const { user } = useAuth();
  const isGlobal = isGlobalFinancialSupervisor(user);

  const [internalRequests, setInternalRequests] = useState<ReplenishmentRequest[]>([]);
  const [internalAgencies, setInternalAgencies] = useState<Agency[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | ReplenishmentStatus>('all');
  const [localAgencyFilter, setLocalAgencyFilter] = useState<string>(agencyFilter);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Record<string, boolean>>({});
  const [activeActionId, setActiveActionId] = useState<string | null>(null);
  const [actionMode, setActionMode] = useState<
    null | 'in_progress' | 'approve' | 'reject' | 'serve'
  >(null);
  const [comment, setComment] = useState('');
  const [fundingSource, setFundingSource] = useState('Trésorerie Centrale Ets AMANI');
  const [amountInput, setAmountInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [localNotice, setLocalNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const notify = useCallback(
    (type: 'success' | 'error', text: string) => {
      setLocalNotice({ type, text });
      onNotify?.(type, text);
    },
    [onNotify]
  );

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [reqs, ags] = await Promise.all([
        db.replenishmentRequests.orderBy('createdAt').reverse().toArray(),
        externalAgencies ? Promise.resolve(externalAgencies) : getAgencies().catch(() => []),
      ]);
      const scoped = reqs.filter((r) => {
        if (isGlobal) return true;
        if (user.role === 'administrateur_agence') {
          return Boolean(user.agencyId && r.agencyId === user.agencyId);
        }
        return r.agentId === user.uid;
      });
      setInternalRequests(scoped);
      if (!externalAgencies) setInternalAgencies(ags);
    } finally {
      setLoading(false);
    }
  }, [user, isGlobal, externalAgencies]);

  useEffect(() => {
    if (!externalRequests) {
      void loadData();
    }
  }, [externalRequests, loadData]);

  useEffect(() => {
    setLocalAgencyFilter(agencyFilter);
  }, [agencyFilter]);

  const allRequests = useMemo(() => {
    const base = externalRequests ?? internalRequests;
    return [...base].sort((a, b) => b.createdAt - a.createdAt);
  }, [externalRequests, internalRequests]);

  const agencies = externalAgencies ?? internalAgencies;

  const countsByStatus = useMemo(() => {
    const counts: Record<'all' | ReplenishmentStatus, number> = {
      all: allRequests.length,
      en_attente: 0,
      en_examen: 0,
      approuvee: 0,
      servie: 0,
      rejetee: 0,
      annulee: 0,
    };
    for (const r of allRequests) {
      if (r.status in counts) counts[r.status] += 1;
    }
    return counts;
  }, [allRequests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRequests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (localAgencyFilter !== 'ALL' && r.agencyId !== localAgencyFilter) return false;
      if (!q) return true;
      return (
        r.reference.toLowerCase().includes(q) ||
        r.agentName.toLowerCase().includes(q) ||
        r.agencyName.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q)
      );
    });
  }, [allRequests, statusFilter, localAgencyFilter, searchQuery]);

  const openActionPanel = (
    req: ReplenishmentRequest,
    mode: 'in_progress' | 'approve' | 'reject' | 'serve'
  ) => {
    setActiveActionId(req.id);
    setActionMode(mode);
    setComment('');
    setFundingSource(req.centralFundingSource || 'Trésorerie Centrale Ets AMANI');
    setAmountInput(String(req.approvedAmount ?? req.requestedAmount));
  };

  const closeActionPanel = () => {
    setActiveActionId(null);
    setActionMode(null);
    setComment('');
  };

  const handleConfirmAction = async (req: ReplenishmentRequest) => {
    if (!user || !actionMode) return;
    setBusy(true);
    try {
      if (actionMode === 'in_progress') {
        await markReplenishmentInProgress({
          requestId: req.id,
          note: comment,
          supervisor: user,
        });
        notify('success', `Commande ${req.reference} marquée en cours de traitement.`);
      } else if (actionMode === 'approve') {
        const parsedAmount = Number(amountInput);
        // Approbation distincte du ravitaillement effectif : creditStockImmediately = false
        await approveReplenishmentRequest({
          requestId: req.id,
          approvedAmount: Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : req.requestedAmount,
          centralFundingSource: fundingSource,
          decisionNote: comment,
          creditStockImmediately: false,
          supervisor: user,
        });
        notify(
          'success',
          `Commande ${req.reference} approuvée. Confirmez le ravitaillement pour la passer en « Servie ».`
        );
      } else if (actionMode === 'reject') {
        if (!comment.trim()) {
          notify('error', 'Veuillez saisir un motif de rejet.');
          setBusy(false);
          return;
        }
        await rejectReplenishmentRequest({
          requestId: req.id,
          rejectionReason: comment,
          supervisor: user,
        });
        notify('success', `Commande ${req.reference} rejetée.`);
      } else if (actionMode === 'serve') {
        const parsedAmount = Number(amountInput);
        await serveReplenishmentRequest({
          requestId: req.id,
          centralFundingSource: fundingSource,
          servedAmount:
            Number.isFinite(parsedAmount) && parsedAmount > 0
              ? parsedAmount
              : req.approvedAmount ?? req.requestedAmount,
          serviceNote: comment,
          supervisor: user,
        });
        notify(
          'success',
          `Ravitaillement confirmé : commande ${req.reference} marquée comme Servie.`
        );
      }
      closeActionPanel();
      if (onUpdated) await onUpdated();
      else await loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Action impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Commandes de ravitaillement des agents ({allRequests.length})
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            L’approbation et la confirmation du ravitaillement effectif (« Servie ») sont deux étapes distinctes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => (onUpdated ? void onUpdated() : void loadData())}
          className="inline-flex min-h-[38px] sm:min-h-[30px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Actualiser</span>
        </button>
      </div>

      {localNotice && !onNotify && (
        <div
          role="alert"
          className={`rounded-lg border p-2.5 text-xs font-medium ${
            localNotice.type === 'success'
              ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
              : 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300'
          }`}
        >
          {localNotice.text}
        </div>
      )}

      {/* Filtres de statut & recherche */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
          {STATUS_FILTERS.map((sf) => (
            <button
              key={sf.id}
              type="button"
              onClick={() => setStatusFilter(sf.id)}
              className={`min-h-[36px] sm:min-h-[28px] whitespace-nowrap shrink-0 rounded-lg px-2.5 text-xs font-semibold tabular-nums transition ${
                statusFilter === sf.id
                  ? 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C]'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {sf.label} ({countsByStatus[sf.id]})
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Référence, agent, agence, motif..."
              className="min-h-[40px] sm:min-h-[32px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-8 pr-3 text-xs text-slate-900 dark:text-white outline-none"
            />
          </div>
          {isGlobal && agencies.length > 0 && (
            <select
              value={localAgencyFilter}
              onChange={(e) => setLocalAgencyFilter(e.target.value)}
              className="min-h-[40px] sm:min-h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              <option value="ALL">Toutes les agences</option>
              {agencies.map((ag) => (
                <option key={ag.id} value={ag.id}>
                  {ag.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {filteredRequests.length === 0 ? (
        <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
          Aucune commande de ravitaillement ne correspond à ces filtres.
        </p>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {filteredRequests.map((r) => {
            const isSelfInitiated = r.agentId === user?.uid;
            const historyExpanded = Boolean(expandedHistoryIds[r.id]);
            const canDecide =
              !isSelfInitiated &&
              (isGlobal ||
                (user?.role === 'administrateur_agence' && user.agencyId === r.agencyId));
            const isActionOpen = activeActionId === r.id && actionMode !== null;

            return (
              <div key={r.id} className="py-3 space-y-2.5 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                        {r.reference}
                      </span>
                      <span className="text-slate-300 dark:text-slate-600">·</span>
                      <span className={`font-bold ${getStatusTextClass(r.status)}`}>
                        {REPLENISHMENT_STATUS_LABELS[r.status] || r.status}
                      </span>
                      <span className="text-slate-300 dark:text-slate-600">·</span>
                      <span className="text-slate-600 dark:text-slate-300 font-medium">
                        {REPLENISHMENT_TYPE_LABELS[r.requestType]}
                      </span>
                      {r.urgency !== 'normale' && (
                        <span className="text-[11px] font-bold text-rose-700 dark:text-rose-400">
                          · {r.urgency === 'critique' ? 'Critique' : 'Urgente'}
                        </span>
                      )}
                      {r.syncStatus === 'pending' && (
                        <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                          · Synchro en attente
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                      <ActorBadge
                        uid={r.agentId}
                        name={r.agentName}
                        size="xxs"
                        maxNameLength={18}
                      />
                      <span>· Agence : <strong>{r.agencyName}</strong></span>
                      <span className="tabular-nums">
                        · {new Date(r.createdAt).toLocaleString('fr-FR')}
                      </span>
                    </div>

                    <p className="text-slate-700 dark:text-slate-200">{r.reason}</p>

                    {r.status === 'approuvee' && (
                      <p className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                        Approuvée — en attente de confirmation du ravitaillement effectif.
                      </p>
                    )}

                    {r.decisionNote && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Instruction / note : {r.decisionNote}
                      </p>
                    )}
                    {r.rejectionReason && (
                      <p className="text-[11px] text-rose-700 dark:text-rose-400">
                        Motif du rejet : {r.rejectionReason}
                      </p>
                    )}
                    {r.serviceNote && r.status === 'servie' && (
                      <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                        Confirmation de service : {r.serviceNote}
                        {r.servedAt ? ` · ${new Date(r.servedAt).toLocaleString('fr-FR')}` : ''}
                      </p>
                    )}

                    {isSelfInitiated && r.status !== 'servie' && r.status !== 'rejetee' && r.status !== 'annulee' && (
                      <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                        Contrôle 4 yeux : validation par un autre superviseur habilité requise.
                      </p>
                    )}
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                    <div className="text-right font-mono tabular-nums">
                      <p className="text-sm font-black text-slate-900 dark:text-white">
                        {formatMoney(r.approvedAmount ?? r.requestedAmount, r.currency)}
                      </p>
                      {r.approvedAmount && r.approvedAmount !== r.requestedAmount && (
                        <p className="text-[10px] text-slate-400">
                          Demandé : {formatMoney(r.requestedAmount, r.currency)}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {canDecide && (r.status === 'en_attente' || r.status === 'approuvee') && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openActionPanel(r, 'in_progress')}
                          className="min-h-[38px] sm:min-h-[28px] rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2.5 text-[11px] font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100 whitespace-nowrap"
                        >
                          En cours
                        </button>
                      )}
                      {canDecide && (r.status === 'en_attente' || r.status === 'en_examen') && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => openActionPanel(r, 'approve')}
                            className="min-h-[38px] sm:min-h-[28px] rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-2.5 text-[11px] font-bold text-white dark:text-[#0B192C] hover:opacity-95 whitespace-nowrap"
                          >
                            Approuver
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => openActionPanel(r, 'reject')}
                            className="min-h-[38px] sm:min-h-[28px] rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-2.5 text-[11px] font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100 whitespace-nowrap"
                          >
                            Rejeter
                          </button>
                        </>
                      )}
                      {canDecide && (r.status === 'approuvee' || r.status === 'en_examen') && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openActionPanel(r, 'serve')}
                          className="min-h-[38px] sm:min-h-[28px] rounded-lg bg-emerald-700 px-2.5 text-[11px] font-bold text-white hover:bg-emerald-800 whitespace-nowrap"
                        >
                          Confirmer servie
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedHistoryIds((prev) => ({ ...prev, [r.id]: !prev[r.id] }))
                        }
                        className="min-h-[38px] sm:min-h-[28px] inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <span>Historique</span>
                        {historyExpanded ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Panneau de décision contextuel avec commentaire / source */}
                {isActionOpen && (
                  <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 space-y-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                      {actionMode === 'approve' && <CheckCircle2 className="h-3.5 w-3.5 text-blue-600" />}
                      {actionMode === 'reject' && <XCircle className="h-3.5 w-3.5 text-rose-600" />}
                      {actionMode === 'in_progress' && <Clock3 className="h-3.5 w-3.5 text-amber-600" />}
                      {actionMode === 'serve' && <Send className="h-3.5 w-3.5 text-emerald-600" />}
                      <span>
                        {actionMode === 'in_progress'
                          ? 'Marquer en cours de traitement'
                          : actionMode === 'approve'
                            ? 'Approuver la commande (sans marquer servie)'
                            : actionMode === 'reject'
                              ? 'Rejeter la commande'
                              : 'Confirmer le ravitaillement effectif (Servie)'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(actionMode === 'approve' || actionMode === 'serve') && (
                        <>
                          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Montant ({r.currency})
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              value={amountInput}
                              onChange={(e) => setAmountInput(e.target.value)}
                              className="mt-1 min-h-[38px] sm:min-h-[32px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
                            />
                          </label>
                          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            Source de financement *
                            <input
                              type="text"
                              value={fundingSource}
                              onChange={(e) => setFundingSource(e.target.value)}
                              className="mt-1 min-h-[38px] sm:min-h-[32px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                            />
                          </label>
                        </>
                      )}
                      <label className="sm:col-span-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        {actionMode === 'reject'
                          ? 'Motif du rejet *'
                          : actionMode === 'serve'
                            ? 'Commentaire / référence de remise'
                            : 'Commentaire ou instruction'}
                        <input
                          type="text"
                          value={comment}
                          onChange={(e) => setComment(e.target.value)}
                          placeholder={
                            actionMode === 'reject'
                              ? 'Expliquez la raison du rejet...'
                              : 'Ajoutez une instruction pour l’agent...'
                          }
                          className="mt-1 min-h-[38px] sm:min-h-[32px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                        />
                      </label>
                    </div>

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={closeActionPanel}
                        className="min-h-[38px] sm:min-h-[30px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        Annuler
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleConfirmAction(r)}
                        className={`min-h-[38px] sm:min-h-[30px] inline-flex items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold text-white disabled:opacity-50 ${
                          actionMode === 'reject'
                            ? 'bg-rose-700 hover:bg-rose-800'
                            : actionMode === 'serve'
                              ? 'bg-emerald-700 hover:bg-emerald-800'
                              : actionMode === 'in_progress'
                                ? 'bg-amber-600 hover:bg-amber-700'
                                : 'bg-[#0B192C] dark:bg-[#C58B39] dark:text-[#0B192C]'
                        }`}
                      >
                        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        <span>Confirmer</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Historique détaillé des changements de statut */}
                {historyExpanded && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 space-y-2">
                    <p className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                      Historique des statuts ({r.history.length})
                    </p>
                    <div className="space-y-1.5">
                      {r.history.map((evt) => (
                        <div
                          key={evt.id}
                          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 border-b border-slate-200/70 dark:border-slate-800 pb-1.5 last:border-b-0 last:pb-0 text-[11px]"
                        >
                          <div className="space-y-0.5">
                            <p className="font-semibold text-slate-800 dark:text-slate-100">
                              {evt.action}
                              {(evt.fromStatus || evt.toStatus) && (
                                <span className="ml-1.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                  ({evt.fromStatus || 'initial'} → {evt.toStatus || r.status})
                                </span>
                              )}
                            </p>
                            {evt.note && (
                              <p className="text-slate-600 dark:text-slate-300">{evt.note}</p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 text-slate-500 dark:text-slate-400 shrink-0">
                            <ActorBadge
                              uid={evt.actorUid}
                              name={evt.actorName}
                              size="xxs"
                              maxNameLength={16}
                            />
                            <span className="tabular-nums">
                              {new Date(evt.timestamp).toLocaleString('fr-FR')}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
