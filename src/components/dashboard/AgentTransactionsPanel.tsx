import {
  ArrowDownCircle,
  ArrowUpCircle,
  Calendar,
  CheckCircle2,
  Clock3,
  FileDown,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Wallet,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import ActorBadge from '../common/ActorBadge';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/db';
import { getAgency } from '../../services/AgencyService';
import {
  markVirtualTransactionAsServed,
  recordAgentTransaction,
} from '../../services/AgentTransactionService';
import {
  formatMoney,
  reconcileAndPersistAgentStock,
  roundCurrency,
} from '../../services/FinancialLedgerService';
import { triggerSyncNow } from '../../services/SyncWorker';
import { exportTransactionsReportPdf } from '../../services/PdfExportService';
import { exportTransactionsCsv } from '../../services/CsvExportService';
import type {
  AgentFundStock,
  CurrencyCode,
  FinancialOperator,
  FinancialTransaction,
} from '../../types/financialSupervision';

type TxCategoryTab = 'all' | 'depot' | 'retrait' | 'virtuel';
type VirtualSubFilter = 'all' | 'recu' | 'servi';
type DatePreset = 'today' | 'yesterday' | 'week' | 'month' | 'custom';
type FormKind = null | 'depot' | 'retrait' | 'virtuel';

interface AgentTransactionsPanelProps {
  onOpenCommandes?: () => void;
}

const OPERATOR_OPTIONS: Array<{ value: FinancialOperator; label: string }> = [
  { value: 'vodacom', label: 'Vodacom M-Pesa' },
  { value: 'airtel', label: 'Airtel Money' },
  { value: 'orange', label: 'Orange Money' },
  { value: 'africell', label: 'Afrimoney' },
  { value: 'caisse_interne', label: 'Caisse interne' },
];

function getTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getCurrentTimeHm(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function computeDateRange(
  preset: DatePreset,
  customStart: string,
  customEnd: string
): { start: number | null; end: number | null } {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86_400_000;

  if (preset === 'today') {
    return { start: startOfToday, end: startOfToday + dayMs - 1 };
  }
  if (preset === 'yesterday') {
    return { start: startOfToday - dayMs, end: startOfToday - 1 };
  }
  if (preset === 'week') {
    const dayOfWeek = (now.getDay() + 6) % 7; // Lundi = 0
    const startOfWeek = startOfToday - dayOfWeek * dayMs;
    return { start: startOfWeek, end: startOfToday + dayMs - 1 };
  }
  if (preset === 'month') {
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    return { start: startOfMonth, end: startOfToday + dayMs - 1 };
  }

  let start: number | null = null;
  let end: number | null = null;
  if (customStart) {
    const [y, m, d] = customStart.split('-').map(Number);
    if (y && m && d) start = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  }
  if (customEnd) {
    const [y, m, d] = customEnd.split('-').map(Number);
    if (y && m && d) end = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
  }
  return { start, end };
}

function isDepotTx(tx: FinancialTransaction): boolean {
  return tx.transactionType === 'depot_client' || tx.transactionType === 'depot_abonne';
}

function isRetraitTx(tx: FinancialTransaction): boolean {
  return tx.transactionType === 'retrait_client' || tx.transactionType === 'retrait_abonne';
}

function isVirtuelTx(tx: FinancialTransaction): boolean {
  return tx.transactionType === 'transaction_virtuelle';
}

function getOperatorLabel(op: FinancialOperator): string {
  return OPERATOR_OPTIONS.find((item) => item.value === op)?.label || op;
}

interface BucketTotal {
  count: number;
  usd: number;
  cdf: number;
}

function summarizeBucket(list: FinancialTransaction[]): BucketTotal {
  let usd = 0;
  let cdf = 0;
  for (const tx of list) {
    if (tx.currency === 'USD') usd += tx.amount;
    else cdf += tx.amount;
  }
  return {
    count: list.length,
    usd: roundCurrency(usd),
    cdf: roundCurrency(cdf),
  };
}

export default function AgentTransactionsPanel({
  onOpenCommandes,
}: AgentTransactionsPanelProps) {
  const { user } = useAuth();
  const [agencyName, setAgencyName] = useState('');
  const [transactions, setTransactions] = useState<FinancialTransaction[]>([]);
  const [stocks, setStocks] = useState<AgentFundStock[]>([]);
  const [loading, setLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Filtres
  const [categoryTab, setCategoryTab] = useState<TxCategoryTab>('all');
  const [virtualFilter, setVirtualFilter] = useState<VirtualSubFilter>('all');
  const [datePreset, setDatePreset] = useState<DatePreset>('today');
  const [customStart, setCustomStart] = useState<string>(getTodayIso);
  const [customEnd, setCustomEnd] = useState<string>(getTodayIso);
  const [searchQuery, setSearchQuery] = useState('');

  // Formulaire d'enregistrement
  const [openForm, setOpenForm] = useState<FormKind>(null);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [operator, setOperator] = useState<FinancialOperator>('vodacom');
  const [senderPhone, setSenderPhone] = useState('');
  const [beneficiaryPhone, setBeneficiaryPhone] = useState('');
  const [externalRef, setExternalRef] = useState('');
  const [txDate, setTxDate] = useState<string>(getTodayIso);
  const [txTime, setTxTime] = useState<string>(getCurrentTimeHm);
  const [initialVirtualStatus, setInitialVirtualStatus] = useState<
    'recu' | 'en_attente_service'
  >('recu');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
    showReplenishCta?: boolean;
  } | null>(null);

  // Action « Marquer comme servi »
  const [servingTxId, setServingTxId] = useState<string | null>(null);
  const [serveNote, setServeNote] = useState('');
  const [servingBusy, setServingBusy] = useState(false);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      let resolvedAgency = user.agencyId || 'Agence locale';
      if (user.agencyId) {
        const ag = await getAgency(user.agencyId).catch(() => null);
        if (ag?.name) resolvedAgency = ag.name;
      }
      setAgencyName(resolvedAgency);

      const allTxs = await db.financialTransactions.orderBy('createdAt').reverse().toArray();
      const isGlobal =
        user.role === 'directeur_general' || user.role === 'administrateur_systeme';
      const isAgencyAdmin = user.role === 'administrateur_agence';

      // Isolation stricte RBAC : l'agent ne voit que ses propres transactions
      const scoped = allTxs.filter((tx) => {
        if (isGlobal) return true;
        if (isAgencyAdmin) return Boolean(user.agencyId && tx.agencyId === user.agencyId);
        return tx.agentId === user.uid;
      });
      setTransactions(scoped);

      if (user.role === 'agent') {
        const [usdStock, cdfStock] = await Promise.all([
          reconcileAndPersistAgentStock({
            agentId: user.uid,
            agentName: user.displayName,
            agencyId: user.agencyId ?? null,
            agencyName: resolvedAgency,
            currency: 'USD',
          }),
          reconcileAndPersistAgentStock({
            agentId: user.uid,
            agentName: user.displayName,
            agencyId: user.agencyId ?? null,
            agencyName: resolvedAgency,
            currency: 'CDF',
          }),
        ]);
        setStocks([usdStock, cdfStock]);
      }
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Filtrage temporel
  const periodTransactions = useMemo(() => {
    const { start, end } = computeDateRange(datePreset, customStart, customEnd);
    return transactions.filter((tx) => {
      const ts = tx.deviceTimestamp || tx.createdAt;
      if (start !== null && ts < start) return false;
      if (end !== null && ts > end) return false;
      return true;
    });
  }, [transactions, datePreset, customStart, customEnd]);

  // Résumé dynamique (compteurs ET montants séparés par devise)
  const summary = useMemo(() => {
    const depots = periodTransactions.filter(isDepotTx);
    const retraits = periodTransactions.filter(isRetraitTx);
    const virtuelsRecus = periodTransactions.filter(
      (tx) => isVirtuelTx(tx) && tx.virtualServiceStatus !== 'servi'
    );
    const virtuelsServis = periodTransactions.filter(
      (tx) => isVirtuelTx(tx) && tx.virtualServiceStatus === 'servi'
    );

    return {
      depots: summarizeBucket(depots),
      retraits: summarizeBucket(retraits),
      virtuelsRecus: summarizeBucket(virtuelsRecus),
      virtuelsServis: summarizeBucket(virtuelsServis),
    };
  }, [periodTransactions]);

  const displayedTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return periodTransactions.filter((tx) => {
      if (categoryTab === 'depot' && !isDepotTx(tx)) return false;
      if (categoryTab === 'retrait' && !isRetraitTx(tx)) return false;
      if (categoryTab === 'virtuel') {
        if (!isVirtuelTx(tx)) return false;
        if (virtualFilter === 'recu' && tx.virtualServiceStatus === 'servi') return false;
        if (virtualFilter === 'servi' && tx.virtualServiceStatus !== 'servi') return false;
      }
      if (!q) return true;
      return (
        tx.reference.toLowerCase().includes(q) ||
        (tx.externalOperatorRef || '').toLowerCase().includes(q) ||
        (tx.senderPhone || '').toLowerCase().includes(q) ||
        (tx.clientPhone || '').toLowerCase().includes(q) ||
        (tx.beneficiaryPhone || '').toLowerCase().includes(q) ||
        (tx.agentName || '').toLowerCase().includes(q) ||
        (tx.operator || '').toLowerCase().includes(q) ||
        (tx.notes || '').toLowerCase().includes(q)
      );
    });
  }, [periodTransactions, categoryTab, virtualFilter, searchQuery]);

  const handleOpenForm = (kind: Exclude<FormKind, null>) => {
    setFeedback(null);
    setOpenForm((prev) => (prev === kind ? null : kind));
    setTxDate(getTodayIso());
    setTxTime(getCurrentTimeHm());
    setCategoryTab(kind);
  };

  const resetFormFields = () => {
    setAmount('');
    setSenderPhone('');
    setBeneficiaryPhone('');
    setExternalRef('');
    setNotes('');
    setTxDate(getTodayIso());
    setTxTime(getCurrentTimeHm());
    setInitialVirtualStatus('recu');
  };

  const handleSubmitTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !openForm) return;
    setFeedback(null);

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFeedback({ type: 'error', text: 'Veuillez saisir un montant strictement positif.' });
      return;
    }

    if (openForm === 'depot' && !senderPhone.trim() && !beneficiaryPhone.trim()) {
      setFeedback({
        type: 'error',
        text: 'Renseignez au moins le numéro expéditeur ou bénéficiaire du dépôt.',
      });
      return;
    }
    if (openForm === 'retrait' && !beneficiaryPhone.trim()) {
      setFeedback({
        type: 'error',
        text: 'Le numéro bénéficiaire / client est requis pour un retrait.',
      });
      return;
    }
    if (openForm === 'virtuel' && (!senderPhone.trim() || !beneficiaryPhone.trim())) {
      setFeedback({
        type: 'error',
        text: 'Les numéros expéditeur et bénéficiaire sont requis pour une transaction virtuelle.',
      });
      return;
    }

    let customTimestamp = Date.now();
    if (txDate) {
      const [y, m, d] = txDate.split('-').map(Number);
      const [hh, mm] = (txTime || '00:00').split(':').map(Number);
      if (y && m && d) {
        customTimestamp = new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0).getTime();
      }
    }

    setSubmitting(true);
    try {
      const transactionType =
        openForm === 'depot'
          ? 'depot_client'
          : openForm === 'retrait'
            ? 'retrait_client'
            : 'transaction_virtuelle';

      const res = await recordAgentTransaction({
        transactionType,
        operator,
        externalOperatorRef: externalRef.trim() || null,
        clientPhone: senderPhone.trim() || beneficiaryPhone.trim() || null,
        senderPhone: senderPhone.trim() || null,
        beneficiaryPhone: beneficiaryPhone.trim() || null,
        virtualDirection: openForm === 'virtuel' ? 'recu' : null,
        virtualServiceStatus: openForm === 'virtuel' ? initialVirtualStatus : null,
        settlementMode: 'cash_collecte',
        currency,
        amount: numericAmount,
        notes: notes.trim() || null,
        agencyName: agencyName || user.agencyId || 'Agence locale',
        deviceTimestamp: customTimestamp,
        agent: user,
      });

      setFeedback({
        type: 'success',
        text:
          openForm === 'virtuel'
            ? `Transaction virtuelle ${res.transaction.reference} enregistrée (${initialVirtualStatus === 'en_attente_service' ? 'En attente de service' : 'Reçue'}). Marquez-la comme « Servie » uniquement après remise effective.`
            : `${openForm === 'depot' ? 'Dépôt' : 'Retrait'} ${res.transaction.reference} enregistré (${formatMoney(numericAmount, currency)}).`,
      });
      resetFormFields();
      setOpenForm(null);
      await loadData();
      void triggerSyncNow();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur lors de l’enregistrement.';
      const isInsufficient =
        message.toLowerCase().includes('insuffisant') ||
        message.toLowerCase().includes('réapprovisionnement');
      setFeedback({
        type: 'error',
        text: message,
        showReplenishCta: isInsufficient && Boolean(onOpenCommandes),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmServed = async (tx: FinancialTransaction) => {
    if (!user) return;
    setServingBusy(true);
    setFeedback(null);
    try {
      const updated = await markVirtualTransactionAsServed({
        transactionId: tx.id,
        serviceNote: serveNote,
        actor: user,
      });
      setServingTxId(null);
      setServeNote('');
      setFeedback({
        type: 'success',
        text: `Transaction ${updated.reference} marquée comme Servie par ${user.displayName}.`,
      });
      await loadData();
      void triggerSyncNow();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Impossible de marquer comme servie.',
      });
    } finally {
      setServingBusy(false);
    }
  };

  const canRecord = user?.role === 'agent';

  return (
    <div className="space-y-3.5">
      {/* Disponibilités rapides de l'agent connecté */}
      {canRecord && stocks.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {stocks.map((st) => (
            <div
              key={st.id}
              className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Disponible guichet · {st.currency}
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums">
                  <span className="font-bold text-slate-900 dark:text-white">
                    Cash : {formatMoney(st.physicalCashAvailable, st.currency)}
                  </span>
                  <span className="font-bold text-blue-700 dark:text-blue-400">
                    Virtuel : {formatMoney(st.virtualCreditAvailable, st.currency)}
                  </span>
                </div>
              </div>
              <Wallet className="h-5 w-5 shrink-0 text-[#C58B39]" />
            </div>
          ))}
        </div>
      )}

      {/* Filtres de période + Actions d'enregistrement direct */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5 sm:pb-0">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400 mr-0.5" />
            {(
              [
                { id: 'today', label: "Aujourd'hui" },
                { id: 'yesterday', label: 'Hier' },
                { id: 'week', label: 'Cette semaine' },
                { id: 'month', label: 'Ce mois' },
                { id: 'custom', label: 'Personnalisée' },
              ] as Array<{ id: DatePreset; label: string }>
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setDatePreset(preset.id)}
                className={`min-h-[38px] sm:min-h-[30px] whitespace-nowrap shrink-0 rounded-lg px-2.5 text-xs font-semibold transition ${
                  datePreset === preset.id
                    ? 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C]'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex min-h-[38px] sm:min-h-[30px] self-start sm:self-auto items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualiser</span>
          </button>
        </div>

        {datePreset === 'custom' && (
          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Du
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="mt-1 min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-900 dark:text-white tabular-nums"
              />
            </label>
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Au
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="mt-1 min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-900 dark:text-white tabular-nums"
              />
            </label>
          </div>
        )}
      </div>

      {/* Résumé compact & dynamique : compteurs et montants séparés (USD / CDF distincts) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span>Total dépôts</span>
            <ArrowDownCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <p className="mt-1 text-base sm:text-lg font-black tabular-nums text-slate-900 dark:text-white">
            {summary.depots.count}{' '}
            <span className="text-[11px] font-semibold text-slate-400">op.</span>
          </p>
          <div className="mt-1 space-y-0.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <p>{formatMoney(summary.depots.usd, 'USD')}</p>
            <p>{formatMoney(summary.depots.cdf, 'CDF')}</p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span>Total retraits</span>
            <ArrowUpCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
          </div>
          <p className="mt-1 text-base sm:text-lg font-black tabular-nums text-slate-900 dark:text-white">
            {summary.retraits.count}{' '}
            <span className="text-[11px] font-semibold text-slate-400">op.</span>
          </p>
          <div className="mt-1 space-y-0.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <p>{formatMoney(summary.retraits.usd, 'USD')}</p>
            <p>{formatMoney(summary.retraits.cdf, 'CDF')}</p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span>Virtuels reçus</span>
            <Clock3 className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
          </div>
          <p className="mt-1 text-base sm:text-lg font-black tabular-nums text-amber-700 dark:text-amber-400">
            {summary.virtuelsRecus.count}{' '}
            <span className="text-[11px] font-semibold text-slate-400">à servir</span>
          </p>
          <div className="mt-1 space-y-0.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <p>{formatMoney(summary.virtuelsRecus.usd, 'USD')}</p>
            <p>{formatMoney(summary.virtuelsRecus.cdf, 'CDF')}</p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <span>Virtuels servis</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <p className="mt-1 text-base sm:text-lg font-black tabular-nums text-emerald-700 dark:text-emerald-400">
            {summary.virtuelsServis.count}{' '}
            <span className="text-[11px] font-semibold text-slate-400">servis</span>
          </p>
          <div className="mt-1 space-y-0.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <p>{formatMoney(summary.virtuelsServis.usd, 'USD')}</p>
            <p>{formatMoney(summary.virtuelsServis.cdf, 'CDF')}</p>
          </div>
        </div>
      </div>

      {/* Boutons d'action directe pour enregistrer Dépôt / Retrait / Virtuel + Export PDF */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {canRecord ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleOpenForm('depot')}
              className={`inline-flex min-h-[42px] sm:min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition ${
                openForm === 'depot'
                  ? 'bg-emerald-700 text-white'
                  : 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C] hover:opacity-95'
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Nouveau dépôt</span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenForm('retrait')}
              className={`inline-flex min-h-[42px] sm:min-h-[36px] items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition ${
                openForm === 'retrait'
                  ? 'border-rose-600 bg-rose-600 text-white'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Nouveau retrait</span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenForm('virtuel')}
              className={`inline-flex min-h-[42px] sm:min-h-[36px] items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition ${
                openForm === 'virtuel'
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>Nouveau virtuel</span>
            </button>
          </div>
        ) : (
          <div />
        )}

        <button
          type="button"
          disabled={displayedTransactions.length === 0 || exportingPdf}
          onClick={async () => {
            if (displayedTransactions.length === 0 || exportingPdf) return;
            setExportingPdf(true);
            try {
              const presetLabels: Record<DatePreset, string> = {
                today: "Aujourd'hui",
                yesterday: 'Hier',
                week: 'Cette semaine',
                month: 'Ce mois',
                custom: 'Période personnalisée',
              };
              const filterParts = [
                `Période : ${presetLabels[datePreset]}`,
                categoryTab !== 'all' ? `Catégorie : ${categoryTab}` : '',
                categoryTab === 'virtuel' && virtualFilter !== 'all'
                  ? `Statut virtuel : ${virtualFilter}`
                  : '',
                searchQuery.trim() ? `Recherche : « ${searchQuery.trim()} »` : '',
              ].filter(Boolean);
              const { filename } = await exportTransactionsReportPdf(displayedTransactions, {
                user,
                agencyLabel: agencyName,
                filterDescription: filterParts.join(' · '),
              });
              setFeedback({
                type: 'success',
                text: `Rapport PDF généré (${displayedTransactions.length} transaction(s)) : ${filename}`,
              });
            } catch (err) {
              setFeedback({
                type: 'error',
                text: err instanceof Error ? err.message : 'Erreur lors de la génération du PDF.',
              });
            } finally {
              setExportingPdf(false);
            }
          }}
          className="inline-flex min-h-[42px] sm:min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
        >
          <FileDown className="h-3.5 w-3.5" />
          <span>{exportingPdf ? 'Génération...' : `Rapport PDF (${displayedTransactions.length})`}</span>
        </button>
        <button
          type="button"
          disabled={displayedTransactions.length === 0}
          onClick={() => {
            const { fileName, rowCount } = exportTransactionsCsv(displayedTransactions, {
              scopeLabel: agencyName || 'agent',
            });
            setFeedback({
              type: 'success',
              text: `Export CSV/Excel téléchargé (${rowCount} transaction(s)) : ${fileName}`,
            });
          }}
          title="Exporter en CSV compatible Excel (UTF-8, USD et CDF séparés)"
          className="inline-flex min-h-[42px] sm:min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 text-xs font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 disabled:opacity-50"
        >
          <FileSpreadsheet className="h-3.5 w-3.5" />
          <span>{`CSV / Excel (${displayedTransactions.length})`}</span>
        </button>
      </div>

      {feedback && (
        <div
          role="alert"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-xs font-medium ${
            feedback.type === 'success'
              ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
              : 'border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <div className="flex items-center gap-2">
            {feedback.showReplenishCta && onOpenCommandes && (
              <button
                type="button"
                onClick={onOpenCommandes}
                className="rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3 py-1.5 text-[11px] font-bold text-white dark:text-[#0B192C] whitespace-nowrap"
              >
                Commander au DG
              </button>
            )}
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10"
              aria-label="Fermer le message"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Formulaire d'enregistrement rapide */}
      {openForm && user && (
        <form
          onSubmit={(e) => void handleSubmitTransaction(e)}
          className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3"
        >
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {openForm === 'depot'
                  ? 'Enregistrer un dépôt'
                  : openForm === 'retrait'
                    ? 'Enregistrer un retrait'
                    : 'Enregistrer une transaction virtuelle'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Agent : <strong className="text-slate-800 dark:text-slate-200">{user.displayName}</strong> · Agence :{' '}
                <strong className="text-slate-800 dark:text-slate-200">{agencyName}</strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpenForm(null)}
              className="flex h-9 w-9 sm:h-7 sm:w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Fermer le formulaire"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Montant *
              <div className="mt-1 flex gap-1.5">
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono tabular-nums text-slate-900 dark:text-white"
                />
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                  className="min-h-[42px] sm:min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-bold text-slate-900 dark:text-white"
                >
                  <option value="USD">USD</option>
                  <option value="CDF">CDF</option>
                </select>
              </div>
            </label>

            <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Réseau / Opérateur *
              <select
                value={operator}
                onChange={(e) => setOperator(e.target.value as FinancialOperator)}
                className="mt-1 min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-900 dark:text-white"
              >
                {OPERATOR_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              {openForm === 'retrait'
                ? 'Numéro expéditeur / réf. retrait'
                : openForm === 'depot'
                  ? 'Numéro expéditeur / client *'
                  : 'Numéro expéditeur *'}
              <input
                type="text"
                value={senderPhone}
                onChange={(e) => setSenderPhone(e.target.value)}
                required={openForm === 'virtuel'}
                placeholder="Ex. +243..."
                className="mt-1 min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono text-slate-900 dark:text-white"
              />
            </label>

            <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              {openForm === 'depot'
                ? 'Numéro bénéficiaire / destination'
                : 'Numéro bénéficiaire / client *'}
              <input
                type="text"
                value={beneficiaryPhone}
                onChange={(e) => setBeneficiaryPhone(e.target.value)}
                required={openForm === 'retrait' || openForm === 'virtuel'}
                placeholder="Ex. +243..."
                className="mt-1 min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono text-slate-900 dark:text-white"
              />
            </label>

            <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Référence transaction (optionnel)
              <input
                type="text"
                value={externalRef}
                onChange={(e) => setExternalRef(e.target.value)}
                placeholder="Ex. CI240101.1234..."
                className="mt-1 min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono text-slate-900 dark:text-white"
              />
            </label>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Date
                <input
                  type="date"
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value)}
                  className="mt-1 min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 text-xs tabular-nums text-slate-900 dark:text-white"
                />
              </label>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Heure
                <input
                  type="time"
                  value={txTime}
                  onChange={(e) => setTxTime(e.target.value)}
                  className="mt-1 min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 text-xs tabular-nums text-slate-900 dark:text-white"
                />
              </label>
            </div>

            {openForm === 'virtuel' && (
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Statut initial (non servi)
                <select
                  value={initialVirtualStatus}
                  onChange={(e) =>
                    setInitialVirtualStatus(e.target.value as 'recu' | 'en_attente_service')
                  }
                  className="mt-1 min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs text-slate-900 dark:text-white"
                >
                  <option value="recu">Reçu (à traiter)</option>
                  <option value="en_attente_service">En attente de service</option>
                </select>
              </label>
            )}

            <label
              className={`text-xs font-semibold text-slate-700 dark:text-slate-200 ${
                openForm === 'virtuel' ? 'sm:col-span-2' : 'sm:col-span-2 lg:col-span-3'
              }`}
            >
              Observations (optionnel)
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Précision utile pour la traçabilité..."
                className="mt-1 min-h-[42px] sm:min-h-[36px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {openForm === 'virtuel'
                ? "Aucune transaction virtuelle n'est considérée comme servie automatiquement."
                : 'Enregistrement hors-ligne compatible avec synchronisation automatique.'}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOpenForm(null)}
                className="min-h-[42px] sm:min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[42px] sm:min-h-[36px] rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-4 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-95 disabled:opacity-50"
              >
                {submitting ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Liste par catégorie : Toutes / Dépôt / Retrait / Virtuel */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 border-b border-slate-100 dark:border-slate-800 pb-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            {(
              [
                { id: 'all', label: `Toutes (${periodTransactions.length})` },
                { id: 'depot', label: `Dépôt (${summary.depots.count})` },
                { id: 'retrait', label: `Retrait (${summary.retraits.count})` },
                {
                  id: 'virtuel',
                  label: `Virtuel (${summary.virtuelsRecus.count + summary.virtuelsServis.count})`,
                },
              ] as Array<{ id: TxCategoryTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryTab(tab.id)}
                className={`min-h-[40px] sm:min-h-[32px] whitespace-nowrap shrink-0 rounded-lg px-3 text-xs font-semibold transition ${
                  categoryTab === tab.id
                    ? 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C]'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Référence, numéro, réseau..."
              className="min-h-[40px] sm:min-h-[32px] w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-8 pr-3 text-xs text-slate-900 dark:text-white outline-none"
            />
          </div>
        </div>

        {/* Sous-filtre Virtuels reçus vs Virtuels servis */}
        {categoryTab === 'virtuel' && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                {
                  id: 'all',
                  label: `Tous (${summary.virtuelsRecus.count + summary.virtuelsServis.count})`,
                },
                { id: 'recu', label: `Virtuels reçus (${summary.virtuelsRecus.count})` },
                { id: 'servi', label: `Virtuels servis (${summary.virtuelsServis.count})` },
              ] as Array<{ id: VirtualSubFilter; label: string }>
            ).map((sub) => (
              <button
                key={sub.id}
                type="button"
                onClick={() => setVirtualFilter(sub.id)}
                className={`min-h-[36px] sm:min-h-[28px] rounded-md border px-2.5 font-semibold transition ${
                  virtualFilter === sub.id
                    ? sub.id === 'servi'
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : sub.id === 'recu'
                        ? 'border-amber-600 bg-amber-600 text-white'
                        : 'border-[#0B192C] bg-[#0B192C] text-white dark:border-[#C58B39] dark:bg-[#C58B39] dark:text-[#0B192C]'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {sub.label}
              </button>
            ))}
          </div>
        )}

        {displayedTransactions.length === 0 ? (
          <div className="py-10 text-center text-slate-500 dark:text-slate-400">
            <Clock3 className="mx-auto mb-2 h-6 w-6 text-slate-300 dark:text-slate-600" />
            <p className="text-xs font-semibold">
              Aucune transaction enregistrée sur cette période.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {displayedTransactions.slice(0, 80).map((tx) => {
              const isDepot = isDepotTx(tx);
              const isRetrait = isRetraitTx(tx);
              const isVirt = isVirtuelTx(tx);
              const isServed = isVirt && tx.virtualServiceStatus === 'servi';
              const canServeThis =
                isVirt &&
                !isServed &&
                (user?.role === 'directeur_general' ||
                  user?.role === 'administrateur_systeme' ||
                  (user?.role === 'administrateur_agence' &&
                    user.agencyId &&
                    tx.agencyId === user.agencyId) ||
                  (user?.role === 'agent' && tx.agentId === user.uid));

              const typeLabel = isDepot
                ? 'Dépôt'
                : isRetrait
                  ? 'Retrait'
                  : isVirt
                    ? 'Virtuel'
                    : tx.transactionType.replace(/_/g, ' ');

              return (
                <div key={tx.id} className="py-3 space-y-2 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                          {tx.reference}
                        </span>
                        <span className="text-slate-300 dark:text-slate-600">·</span>
                        <span
                          className={`font-bold ${
                            isDepot
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : isRetrait
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-blue-700 dark:text-blue-400'
                          }`}
                        >
                          {typeLabel}
                        </span>
                        <span className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="text-slate-600 dark:text-slate-300">
                          {getOperatorLabel(tx.operator)}
                        </span>
                        {isVirt && (
                          <>
                            <span className="text-slate-300 dark:text-slate-600">·</span>
                            <span
                              className={`font-bold ${
                                isServed
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {isServed
                                ? 'Servi'
                                : tx.virtualServiceStatus === 'en_attente_service'
                                  ? 'En attente de service'
                                  : 'Reçu'}
                            </span>
                          </>
                        )}
                        {tx.syncStatus === 'pending' && (
                          <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                            · Synchro en attente
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                        {(tx.senderPhone || tx.clientPhone) && (
                          <span className="font-mono">
                            Exp. : <strong>{tx.senderPhone || tx.clientPhone}</strong>
                          </span>
                        )}
                        {tx.beneficiaryPhone && (
                          <span className="font-mono">
                            Bén. : <strong>{tx.beneficiaryPhone}</strong>
                          </span>
                        )}
                        {tx.externalOperatorRef && (
                          <span className="font-mono">
                            Réf. : <strong>{tx.externalOperatorRef}</strong>
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="tabular-nums">
                          {new Date(tx.deviceTimestamp || tx.createdAt).toLocaleString('fr-FR')}
                        </span>
                        <ActorBadge
                          uid={tx.agentId}
                          name={tx.agentName}
                          size="xxs"
                          maxNameLength={18}
                        />
                        <span>· {tx.agencyName}</span>
                      </div>

                      {tx.notes && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 italic">
                          {tx.notes}
                        </p>
                      )}

                      {isServed && tx.servedByName && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                          <ActorBadge
                            uid={tx.servedByUid}
                            name={tx.servedByName}
                            prefixLabel="Servi par"
                            size="xxs"
                            maxNameLength={18}
                          />
                          {tx.servedAt && (
                            <span className="tabular-nums">
                              · {new Date(tx.servedAt).toLocaleString('fr-FR')}
                            </span>
                          )}
                          {tx.serviceNote && <span>· {tx.serviceNote}</span>}
                        </div>
                      )}
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                      <p className="font-mono text-sm font-black tabular-nums text-slate-900 dark:text-white">
                        {formatMoney(tx.amount, tx.currency)}
                      </p>

                      {canServeThis && servingTxId !== tx.id && (
                        <button
                          type="button"
                          onClick={() => {
                            setServingTxId(tx.id);
                            setServeNote('');
                          }}
                          className="min-h-[40px] sm:min-h-[30px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs sm:text-[11px] font-bold text-white hover:bg-emerald-800 whitespace-nowrap"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Marquer servi</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {servingTxId === tx.id && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 p-2.5">
                      <input
                        type="text"
                        value={serveNote}
                        onChange={(e) => setServeNote(e.target.value)}
                        placeholder="Note de confirmation de service (optionnel)..."
                        className="min-h-[40px] sm:min-h-[32px] flex-1 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-white"
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={servingBusy}
                          onClick={() => void handleConfirmServed(tx)}
                          className="min-h-[40px] sm:min-h-[32px] rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          {servingBusy ? 'Validation...' : 'Confirmer servi'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setServingTxId(null)}
                          className="min-h-[40px] sm:min-h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-200"
                        >
                          Annuler
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
