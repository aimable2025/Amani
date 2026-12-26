import {
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock3,
  FileDown,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  Send,
  UserCheck,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import ActorBadge from '../../../components/common/ActorBadge';
import { RadioGroupWithOther, SelectWithOther } from '../../../components/common/FormChoiceControls';
import { useAuth } from '../../../contexts/AuthContext';
import { appendCustomPrecision } from '../../../utils/customFormChoices';
import { db, type LocalInternalNumber } from '../../../lib/db';
import { getAgency } from '../../../services/AgencyService';
import {
  formatMoney,
  reconcileAndPersistAgentStock,
} from '../../../services/FinancialLedgerService';
import {
  cancelReplenishmentRequest,
  submitReplenishmentRequest,
} from '../../../services/ReplenishmentService';
import {
  exportReplenishmentsReportPdf,
  exportSingleReplenishmentPdf,
} from '../../../services/PdfExportService';
import { exportReplenishmentsCsv } from '../../../services/CsvExportService';
import {
  REPLENISHMENT_STATUS_LABELS,
  REPLENISHMENT_TYPE_LABELS,
  type AgentFundStock,
  type CurrencyCode,
  type FinancialOperator,
  type ReplenishmentRequest,
  type ReplenishmentStatus,
} from '../../../types/financialSupervision';
import CommandesClientsModule from './CommandesClientsModule';

const STATUS_FILTER_OPTIONS: Array<{ id: 'all' | ReplenishmentStatus; label: string }> = [
  { id: 'all', label: 'Toutes' },
  { id: 'en_attente', label: 'En attente' },
  { id: 'en_examen', label: 'En cours' },
  { id: 'approuvee', label: 'Approuvées' },
  { id: 'servie', label: 'Servies' },
  { id: 'rejetee', label: 'Rejetées' },
  { id: 'annulee', label: 'Annulées' },
];

function getStatusBadgeClasses(status: ReplenishmentStatus): string {
  switch (status) {
    case 'servie':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
    case 'approuvee':
      return 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300';
    case 'rejetee':
    case 'annulee':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300';
    default:
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
  }
}

interface AgentCommandesHubModuleProps {
  pendingClientOrdersCount?: number;
  onOrdersUpdated?: () => void;
  onClose?: () => void;
}

type CommandesSubTab = 'ravitaillement_dg' | 'clients';

export default function AgentCommandesHubModule({
  pendingClientOrdersCount = 0,
  onOrdersUpdated,
  onClose,
}: AgentCommandesHubModuleProps) {
  const { user } = useAuth();
  const [subTab, setSubTab] = useState<CommandesSubTab>('ravitaillement_dg');
  const [agencyName, setAgencyName] = useState('Agence');
  const [stocks, setStocks] = useState<AgentFundStock[]>([]);
  const [requests, setRequests] = useState<ReplenishmentRequest[]>([]);
  const [internalNumbers, setInternalNumbers] = useState<LocalInternalNumber[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [statusFilter, setStatusFilter] = useState<'all' | ReplenishmentStatus>('all');
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState<string | null>(null);
  const [submissionClock, setSubmissionClock] = useState<string>(() =>
    new Date().toLocaleString('fr-FR'),
  );

  // Formulaire de demande de ravitaillement au Directeur Général
  const [requestType, setRequestType] =
    useState<ReplenishmentRequest['requestType']>('credit_virtuel');
  const [requestTypeCustomActive, setRequestTypeCustomActive] = useState(false);
  const [requestTypeCustom, setRequestTypeCustom] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [requestedAmount, setRequestedAmount] = useState('');
  const [virtualPart, setVirtualPart] = useState('');
  const [cashPart, setCashPart] = useState('');
  const [operator, setOperator] = useState<FinancialOperator>('vodacom');
  const [operatorCustomActive, setOperatorCustomActive] = useState(false);
  const [operatorCustom, setOperatorCustom] = useState('');
  const [internalNumberId, setInternalNumberId] = useState('');
  const [internalNumCustomActive, setInternalNumCustomActive] = useState(false);
  const [internalNumCustom, setInternalNumCustom] = useState('');
  const [urgency, setUrgency] = useState<ReplenishmentRequest['urgency']>('normale');
  const [urgencyCustomActive, setUrgencyCustomActive] = useState(false);
  const [urgencyCustom, setUrgencyCustom] = useState('');
  const [reason, setReason] = useState('');

  const loadReplenishments = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      let resolvedAgencyName = user.agencyId || 'Agence';
      if (user.agencyId) {
        const ag = await getAgency(user.agencyId).catch(() => null);
        if (ag?.name) resolvedAgencyName = ag.name;
      }
      setAgencyName(resolvedAgencyName);

      const [usdStock, cdfStock, allReqs, nums] = await Promise.all([
        reconcileAndPersistAgentStock({
          agentId: user.uid,
          agentName: user.displayName,
          agencyId: user.agencyId ?? null,
          agencyName: resolvedAgencyName,
          currency: 'USD',
        }),
        reconcileAndPersistAgentStock({
          agentId: user.uid,
          agentName: user.displayName,
          agencyId: user.agencyId ?? null,
          agencyName: resolvedAgencyName,
          currency: 'CDF',
        }),
        db.replenishmentRequests
          .where('agentId')
          .equals(user.uid)
          .reverse()
          .sortBy('createdAt'),
        db.internalNumbers.toArray(),
      ]);

      setStocks([usdStock, cdfStock]);
      setRequests(allReqs);
      setInternalNumbers(
        nums.filter(
          (n) =>
            n.status === 'active' &&
            (!user.agencyId || !n.agencyId || n.agencyId === user.agencyId),
        ),
      );
      setSubmissionClock(new Date().toLocaleString('fr-FR'));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadReplenishments();
  }, [loadReplenishments]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setFeedback(null);
    const amount = Number(requestedAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setFeedback({ type: 'error', text: 'Saisissez un montant valide strictement positif.' });
      return;
    }

    setSubmitting(true);
    try {
      let enrichedReason = reason.trim() || 'Demande de ravitaillement opérationnel adressée au DG';
      if (requestTypeCustomActive && requestTypeCustom.trim()) {
        enrichedReason = appendCustomPrecision(enrichedReason, 'Nature souhaitée', requestTypeCustom);
      }
      if (urgencyCustomActive && urgencyCustom.trim()) {
        enrichedReason = appendCustomPrecision(enrichedReason, 'Délai / Urgence', urgencyCustom);
      }
      if (operatorCustomActive && operatorCustom.trim()) {
        enrichedReason = appendCustomPrecision(enrichedReason, 'Opérateur / Canal', operatorCustom);
      }
      if (internalNumCustomActive && internalNumCustom.trim()) {
        enrichedReason = appendCustomPrecision(enrichedReason, 'Numéro cible', internalNumCustom);
      }

      const req = await submitReplenishmentRequest({
        requestType,
        currency,
        requestedAmount: amount,
        virtualAmountPart: requestType === 'mixte' ? Number(virtualPart || 0) : undefined,
        cashAmountPart: requestType === 'mixte' ? Number(cashPart || 0) : undefined,
        operator: requestType !== 'cash_physique' ? operator : 'caisse_interne',
        internalNumberId: internalNumCustomActive ? null : internalNumberId || null,
        reason: enrichedReason,
        urgency,
        agencyName,
        agent: user,
      });

      setRequestedAmount('');
      setVirtualPart('');
      setCashPart('');
      setReason('');
      setRequestTypeCustomActive(false);
      setRequestTypeCustom('');
      setOperatorCustomActive(false);
      setOperatorCustom('');
      setInternalNumCustomActive(false);
      setInternalNumCustom('');
      setUrgencyCustomActive(false);
      setUrgencyCustom('');
      setFeedback({
        type: 'success',
        text: `Demande ${req.reference} transmise au Directeur Général pour validation.`,
      });
      await loadReplenishments();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de la soumission.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelPending = async (requestId: string) => {
    if (!user) return;
    setFeedback(null);
    try {
      await cancelReplenishmentRequest({ requestId, agent: user });
      setFeedback({ type: 'success', text: 'Demande de ravitaillement annulée.' });
      await loadReplenishments();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Impossible d’annuler cette demande.',
      });
    }
  };

  const statusCounts = useMemo(() => {
    const counts: Record<'all' | ReplenishmentStatus, number> = {
      all: requests.length,
      en_attente: 0,
      en_examen: 0,
      approuvee: 0,
      servie: 0,
      rejetee: 0,
      annulee: 0,
    };
    for (const r of requests) {
      counts[r.status] = (counts[r.status] || 0) + 1;
    }
    return counts;
  }, [requests]);

  const filteredRequests = useMemo(() => {
    if (statusFilter === 'all') return requests;
    return requests.filter((r) => r.status === statusFilter);
  }, [requests, statusFilter]);

  const pendingReqCount = requests.filter(
    (r) => r.status === 'en_attente' || r.status === 'en_examen' || r.status === 'approuvee',
  ).length;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
            ESPACE COMMANDES &amp; APPROVISIONNEMENT
          </p>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
            Commandes de Ravitaillement (DG) &amp; Commandes Clients
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800 p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setSubTab('ravitaillement_dg')}
              className={`whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                subTab === 'ravitaillement_dg'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Wallet className="h-3.5 w-3.5" />
              Ravitaillement DG
              {pendingReqCount > 0 && (
                <span className="rounded bg-amber-100 dark:bg-amber-900/50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                  {pendingReqCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('clients')}
              className={`whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                subTab === 'clients'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ClipboardList className="h-3.5 w-3.5" />
              Commandes Clients
              {pendingClientOrdersCount > 0 && (
                <span className="rounded bg-blue-100 dark:bg-blue-900/50 px-1.5 py-0.5 text-[10px] font-bold text-blue-800 dark:text-blue-300">
                  {pendingClientOrdersCount}
                </span>
              )}
            </button>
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
      </div>

      {subTab === 'clients' ? (
        <CommandesClientsModule onOrdersUpdated={onOrdersUpdated} />
      ) : (
        <div className="space-y-4">
          {/* Aperçu Soldes Agent USD / CDF */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {stocks.map((st) => (
              <div
                key={st.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex items-center justify-between"
              >
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Disponible Guichet · {st.currency}
                  </p>
                  <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    Cash : {formatMoney(st.physicalCashAvailable, st.currency)}
                  </p>
                  <p className="text-xs text-blue-700 dark:text-blue-400 font-semibold tabular-nums">
                    Crédit Virtuel : {formatMoney(st.virtualCreditAvailable, st.currency)}
                  </p>
                </div>
                <Wallet className="h-6 w-6 text-[#C58B39]" />
              </div>
            ))}
          </div>

          {feedback && (
            <div
              className={`rounded-xl border p-3 text-xs font-medium ${
                feedback.type === 'success'
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                  : 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Formulaire Demande de Ravitaillement au Directeur Général */}
          <form
            onSubmit={(e) => void handleSubmitRequest(e)}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-[#C58B39]" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Nouvelle demande de ravitaillement au Directeur Général
                </h3>
              </div>
              <button
                type="button"
                onClick={() => void loadReplenishments()}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Actualiser
              </button>
            </div>

            {/* Informations préremplies en lecture seule */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 px-3 py-2 text-[11px]">
              <div className="flex items-center gap-1.5 min-w-0">
                <UserCheck className="h-3.5 w-3.5 text-[#C58B39] shrink-0" />
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Agent :</span>
                <strong className="text-slate-900 dark:text-white truncate">
                  {user?.displayName || '—'}
                </strong>
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <Building2 className="h-3.5 w-3.5 text-[#C58B39] shrink-0" />
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Agence :</span>
                <strong className="text-slate-900 dark:text-white truncate">{agencyName}</strong>
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <Clock3 className="h-3.5 w-3.5 text-[#C58B39] shrink-0" />
                <span className="text-slate-500 dark:text-slate-400 shrink-0">Destinataire :</span>
                <strong className="text-slate-900 dark:text-white truncate">
                  Directeur Général
                </strong>
                <span className="hidden lg:inline text-[10px] text-slate-400 tabular-nums shrink-0">
                  · {submissionClock}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <SelectWithOther
                  label="Nature du ravitaillement"
                  value={requestType}
                  onChange={(val) =>
                    setRequestType(val as ReplenishmentRequest['requestType'])
                  }
                  options={[
                    { value: 'credit_virtuel', label: 'Crédit Virtuel (Float Mobile Money)' },
                    { value: 'cash_physique', label: 'Cash Physique (Caisse Agence)' },
                    { value: 'mixte', label: 'Mixte (Virtuel + Cash)' },
                  ]}
                  mode="enum"
                  customActive={requestTypeCustomActive}
                  onCustomActiveChange={setRequestTypeCustomActive}
                  customValue={requestTypeCustom}
                  onCustomValueChange={setRequestTypeCustom}
                  otherButtonLabel="Autre (+)"
                  otherPlaceholder="Précisez la répartition ou nature de ravitaillement..."
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Devise &amp; Montant *
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={requestedAmount}
                    onChange={(e) => setRequestedAmount(e.target.value)}
                    placeholder="0.00"
                    className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs tabular-nums text-slate-900 dark:text-white"
                    required
                  />
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="min-h-[42px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    <option value="USD">USD</option>
                    <option value="CDF">CDF</option>
                  </select>
                </div>
              </div>

              <div className="sm:col-span-2">
                <RadioGroupWithOther
                  name="agent-hub-urgency"
                  label="Urgence de la demande"
                  value={urgency}
                  onChange={(val) =>
                    setUrgency(val as ReplenishmentRequest['urgency'])
                  }
                  options={[
                    { value: 'normale', label: 'Normale' },
                    { value: 'urgente', label: 'Urgente' },
                    { value: 'critique', label: 'Critique (Rupture)' },
                  ]}
                  mode="enum"
                  customActive={urgencyCustomActive}
                  onCustomActiveChange={setUrgencyCustomActive}
                  customValue={urgencyCustom}
                  onCustomValueChange={setUrgencyCustom}
                  otherLabel="Autre (+)"
                  otherPlaceholder="Précisez l'échéance exacte (ex: Avant 14h pour un client VIP)..."
                  columnsClassName="grid grid-cols-2 sm:grid-cols-4 gap-2"
                />
              </div>

              {requestType !== 'cash_physique' && (
                <div>
                  <SelectWithOther
                    label="Réseau / Opérateur"
                    value={operator}
                    onChange={(val) => setOperator(val as FinancialOperator)}
                    options={[
                      { value: 'vodacom', label: 'Vodacom M-Pesa' },
                      { value: 'airtel', label: 'Airtel Money' },
                      { value: 'orange', label: 'Orange Money' },
                      { value: 'africell', label: 'Afrimoney' },
                      { value: 'caisse_interne', label: 'Caisse Interne' },
                    ]}
                    mode="enum"
                    customActive={operatorCustomActive}
                    onCustomActiveChange={setOperatorCustomActive}
                    customValue={operatorCustom}
                    onCustomValueChange={setOperatorCustom}
                    otherButtonLabel="+"
                    otherPlaceholder="Nom de l'opérateur, banque ou canal spécifique..."
                  />
                </div>
              )}

              {requestType !== 'cash_physique' && (
                <div>
                  <SelectWithOther
                    label="Numéro interne cible (optionnel)"
                    value={internalNumberId}
                    onChange={setInternalNumberId}
                    emptyOptionLabel="Sélectionner (optionnel)"
                    options={internalNumbers.map((num) => ({
                      value: num.id,
                      label: `${num.phoneNumber} (${num.operator.toUpperCase()})`,
                    }))}
                    mode="enum"
                    customActive={internalNumCustomActive}
                    onCustomActiveChange={setInternalNumCustomActive}
                    customValue={internalNumCustom}
                    onCustomValueChange={setInternalNumCustom}
                    otherButtonLabel="+"
                    otherPlaceholder="Saisir un numéro flotte ou compte cible hors liste..."
                  />
                </div>
              )}

              {requestType === 'mixte' && (
                <>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                      Part Virtuel ({currency})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={virtualPart}
                      onChange={(e) => setVirtualPart(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                      Part Cash ({currency})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={cashPart}
                      onChange={(e) => setCashPart(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs tabular-nums text-slate-900 dark:text-white"
                    />
                  </div>
                </>
              )}

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                  Justification / Besoin de service *
                </label>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Ex. Forte demande dépôts M-Pesa USD au guichet principal"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                  required
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-4 py-2 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-95 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {submitting ? 'Envoi...' : 'Envoyer la demande au DG'}
              </button>
            </div>
          </form>

          {/* Historique des demandes */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Historique de mes commandes de ravitaillement ({filteredRequests.length}/{requests.length})
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={filteredRequests.length === 0 || exportingPdf !== null}
                  onClick={async () => {
                    if (filteredRequests.length === 0 || exportingPdf) return;
                    setExportingPdf('all');
                    try {
                      const statusLabel =
                        STATUS_FILTER_OPTIONS.find((o) => o.id === statusFilter)?.label || 'Toutes';
                      const { filename } = await exportReplenishmentsReportPdf(filteredRequests, {
                        user,
                        agencyLabel: agencyName,
                        filterDescription: `Statut : ${statusLabel}`,
                      });
                      setFeedback({
                        type: 'success',
                        text: `Rapport PDF téléchargé (${filteredRequests.length} commande(s)) : ${filename}`,
                      });
                    } catch (err) {
                      setFeedback({
                        type: 'error',
                        text:
                          err instanceof Error ? err.message : 'Erreur lors de la génération du PDF.',
                      });
                    } finally {
                      setExportingPdf(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  <span>{exportingPdf === 'all' ? 'Génération...' : 'Rapport PDF'}</span>
                </button>
                <button
                  type="button"
                  disabled={filteredRequests.length === 0}
                  onClick={() => {
                    const { fileName, rowCount } = exportReplenishmentsCsv(filteredRequests, {
                      scopeLabel: agencyName || 'commandes',
                    });
                    setFeedback({
                      type: 'success',
                      text: `Export CSV/Excel téléchargé (${rowCount} commande(s)) : ${fileName}`,
                    });
                  }}
                  title="Exporter en CSV compatible Excel (UTF-8, USD et CDF séparés)"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>CSV / Excel</span>
                </button>
                </div>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {STATUS_FILTER_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStatusFilter(opt.id)}
                    className={`whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                      statusFilter === opt.id
                        ? 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C]'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {opt.label} ({statusCounts[opt.id] || 0})
                  </button>
                ))}
              </div>
            </div>

            {filteredRequests.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                {requests.length === 0
                  ? 'Aucune demande de ravitaillement soumise pour l’instant.'
                  : 'Aucune commande ne correspond au statut sélectionné.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRequests.map((req) => {
                  const isExpanded = expandedHistoryId === req.id;
                  const historyItems = req.history || [];
                  return (
                    <div key={req.id} className="py-3 space-y-2 text-xs">
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-900 dark:text-white">
                              {req.reference}
                            </span>
                            <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-slate-300">
                              {REPLENISHMENT_TYPE_LABELS[req.requestType] || req.requestType}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${getStatusBadgeClasses(
                                req.status,
                              )}`}
                            >
                              {req.status === 'servie' || req.status === 'approuvee' ? (
                                <CheckCircle2 className="h-3 w-3" />
                              ) : req.status === 'rejetee' || req.status === 'annulee' ? (
                                <XCircle className="h-3 w-3" />
                              ) : (
                                <Clock3 className="h-3 w-3" />
                              )}
                              {REPLENISHMENT_STATUS_LABELS[req.status] || req.status}
                            </span>
                            {req.syncStatus === 'pending' && (
                              <span className="rounded bg-amber-100 dark:bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                                Synchro en attente
                              </span>
                            )}
                          </div>

                          <p className="text-slate-700 dark:text-slate-200 font-medium">
                            {req.reason}
                          </p>

                          {req.status === 'approuvee' && (
                            <p className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                              En attente du ravitaillement effectif par le Directeur Général.
                            </p>
                          )}

                          {req.decisionNote && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-300">
                              <strong>Instruction DG :</strong> {req.decisionNote}
                            </p>
                          )}
                          {req.rejectionReason && (
                            <p className="text-[11px] text-rose-700 dark:text-rose-400">
                              <strong>Motif du rejet :</strong> {req.rejectionReason}
                            </p>
                          )}
                          {req.serviceNote && (
                            <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                              <strong>Confirmation service :</strong> {req.serviceNote}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="tabular-nums">
                              Soumise : {new Date(req.createdAt).toLocaleString('fr-FR')}
                            </span>
                            {req.reviewedByName && (
                              <ActorBadge
                                uid={req.reviewedByUid}
                                name={req.reviewedByName}
                                prefixLabel="· Décidé par"
                                size="xxs"
                                maxNameLength={18}
                              />
                            )}
                            {req.servedByName && (
                              <ActorBadge
                                uid={req.servedByUid}
                                name={req.servedByName}
                                prefixLabel="· Servi par"
                                size="xxs"
                                maxNameLength={18}
                              />
                            )}
                            {req.servedAt && (
                              <span className="tabular-nums">
                                le {new Date(req.servedAt).toLocaleString('fr-FR')}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span className="font-black text-sm tabular-nums text-slate-900 dark:text-white">
                            {formatMoney(req.approvedAmount ?? req.requestedAmount, req.currency)}
                          </span>
                          <button
                            type="button"
                            disabled={exportingPdf !== null}
                            onClick={async () => {
                              if (exportingPdf) return;
                              setExportingPdf(req.id);
                              try {
                                const { filename } = await exportSingleReplenishmentPdf(req, { user });
                                setFeedback({
                                  type: 'success',
                                  text: `Bon PDF téléchargé : ${filename}`,
                                });
                              } catch (err) {
                                setFeedback({
                                  type: 'error',
                                  text:
                                    err instanceof Error
                                      ? err.message
                                      : 'Erreur lors de la génération du PDF.',
                                });
                              } finally {
                                setExportingPdf(null);
                              }
                            }}
                            title={`Télécharger le bon PDF ${req.reference}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            <FileDown className="h-3 w-3" />
                            <span>{exportingPdf === req.id ? '...' : 'PDF'}</span>
                          </button>
                          {historyItems.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setExpandedHistoryId(isExpanded ? null : req.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              {isExpanded ? (
                                <ChevronUp className="h-3 w-3" />
                              ) : (
                                <ChevronDown className="h-3 w-3" />
                              )}
                              Historique ({historyItems.length})
                            </button>
                          )}
                          {req.status === 'en_attente' && (
                            <button
                              type="button"
                              onClick={() => void handleCancelPending(req.id)}
                              className="rounded-lg border border-rose-200 dark:border-rose-800 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            >
                              Annuler
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && historyItems.length > 0 && (
                        <div className="mt-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-2.5 space-y-1.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Journal des statuts
                          </p>
                          {historyItems.map((h, idx) => (
                            <div
                              key={h.id || idx}
                              className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-300"
                            >
                              <span className="tabular-nums text-[10px] text-slate-400">
                                {new Date(h.timestamp).toLocaleString('fr-FR')}
                              </span>
                              <ActorBadge
                                uid={h.actorUid}
                                name={h.actorName}
                                size="xxs"
                                maxNameLength={18}
                              />
                              {(h.fromStatus || h.toStatus) && (
                                <span className="font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                                  {h.fromStatus
                                    ? `${REPLENISHMENT_STATUS_LABELS[h.fromStatus as ReplenishmentStatus] || h.fromStatus} → `
                                    : ''}
                                  {h.toStatus
                                    ? REPLENISHMENT_STATUS_LABELS[h.toStatus as ReplenishmentStatus] || h.toStatus
                                    : ''}
                                </span>
                              )}
                              {(h.note || h.action) && (
                                <span className="text-slate-500 dark:text-slate-400">
                                  — {h.note || h.action}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
