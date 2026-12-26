import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudOff,
  Coins,
  FileDown,
  FileSpreadsheet,
  Filter,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Trash2,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import ActorBadge from '../../../components/common/ActorBadge';
import { SelectWithOther } from '../../../components/common/FormChoiceControls';
import { useAuth } from '../../../contexts/AuthContext';
import { appendCustomPrecision } from '../../../utils/customFormChoices';
import type { LocalDebt, LocalInterAgencyTransfer } from '../../../lib/db';
import { getAgencies, type Agency } from '../../../services/AgencyService';
import {
  createDebtRecord,
  getAuthorizedDebts,
  getAuthorizedTransfers,
  initiateInterAgencyTransfer,
  recordDebtRepayment,
  updateInterAgencyTransferStatus,
} from '../../../services/EnterpriseOperationsService';
import { triggerSyncNow } from '../../../services/SyncWorker';
import { verifyBiometricIdentity } from '../../../services/BiometricAuthService';
import {
  cancelQueuedTransfer,
  formatRetryCountdown,
  getTransferQueueSnapshot,
  retryAllFailedTransfers,
  retryTransferSync,
  subscribeTransferQueue,
  type TransferQueueSnapshot,
} from '../../../services/TransferQueueService';
import {
  computeTransfersReportSummary,
  exportSingleTransferPdf,
  exportTransfersReportPdf,
} from '../../../services/PdfExportService';
import { exportTransfersCsv } from '../../../services/CsvExportService';
import {
  buildTransfersFilterDescription,
  DEFAULT_TRANSFER_FILTERS,
  filterTransfers,
  hasActiveTransferFilters,
  type TransferCurrencyFilter,
  type TransferDirectionFilter,
  type TransferFilterState,
  type TransferPeriodPreset,
  type TransferStatusFilter,
  type TransferTypeFilter,
} from '../../../utils/transferFilters';

interface TreasuryTransfersDebtsModuleProps {
  mode?: 'transfers' | 'debts' | 'both';
  initialTab?: 'transfers' | 'debts';
  onClose?: () => void;
}

export default function TreasuryTransfersDebtsModule({
  mode = 'both',
  initialTab = 'transfers',
  onClose,
}: TreasuryTransfersDebtsModuleProps) {
  const { user } = useAuth();
  const isGlobalRole =
    user?.role === 'administrateur_systeme' || user?.role === 'directeur_general';

  const effectiveInitialTab =
    mode === 'transfers' ? 'transfers' : mode === 'debts' ? 'debts' : initialTab;
  const [activeTab, setActiveTab] = useState<'transfers' | 'debts'>(effectiveInitialTab);

  useEffect(() => {
    if (mode === 'transfers') setActiveTab('transfers');
    if (mode === 'debts') setActiveTab('debts');
  }, [mode]);
  const [transfers, setTransfers] = useState<LocalInterAgencyTransfer[]>([]);
  const [debts, setDebts] = useState<LocalDebt[]>([]);
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Formulaire Transfert Inter-Agences
  const [showTransferForm, setShowTransferForm] = useState(false);
  const [transferType, setTransferType] =
    useState<LocalInterAgencyTransfer['transferType']>('argent_physique');
  const [transferTypeCustomActive, setTransferTypeCustomActive] = useState(false);
  const [transferTypeCustom, setTransferTypeCustom] = useState('');
  const [sourceAgencyId, setSourceAgencyId] = useState<string>(user?.agencyId || '');
  const [targetAgencyId, setTargetAgencyId] = useState<string>('');
  const [trfAmount, setTrfAmount] = useState<string>('');
  const [trfCurrency, setTrfCurrency] = useState<'USD' | 'CDF'>('USD');
  const [trfChannel, setTrfChannel] = useState<string>('Convoyage Coffre / Guichet');
  const [trfReason, setTrfReason] = useState<string>('');
  const [submittingTransfer, setSubmittingTransfer] = useState(false);
  const [transferDraftKey, setTransferDraftKey] = useState<string>(
    () => `trf-req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );

  // État en temps réel de la file d'attente hors-ligne
  const [queueSnapshot, setQueueSnapshot] = useState<TransferQueueSnapshot>({
    connectionState: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online',
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    isSyncing: false,
    pendingCount: 0,
    processingCount: 0,
    failedCount: 0,
    totalUnsynced: 0,
    nextRetryAt: null,
    lastSyncAt: null,
    lastSyncError: null,
    items: [],
  });
  const [showQueueDetails, setShowQueueDetails] = useState(false);
  const [manualSyncBusy, setManualSyncBusy] = useState(false);
  const [exportingPdf, setExportingPdf] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [transferFilters, setTransferFilters] =
    useState<TransferFilterState>(DEFAULT_TRANSFER_FILTERS);

  // Formulaire Nouvelle Dette
  const [showDebtForm, setShowDebtForm] = useState(false);
  const [debtCategory, setDebtCategory] = useState<LocalDebt['category']>('client');
  const [debtCategoryCustomActive, setDebtCategoryCustomActive] = useState(false);
  const [debtCategoryCustom, setDebtCategoryCustom] = useState('');
  const [debtorName, setDebtorName] = useState<string>('');
  const [debtorPhone, setDebtorPhone] = useState<string>('');
  const [debtAgencyId, setDebtAgencyId] = useState<string>(user?.agencyId || '');
  const [debtCurrency, setDebtCurrency] = useState<'USD' | 'CDF'>('USD');
  const [debtAmount, setDebtAmount] = useState<string>('');
  const [debtReason, setDebtReason] = useState<string>('');
  const [debtDueDate, setDebtDueDate] = useState<string>(
    new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
  );

  // Remboursement unitaire sur une dette
  const [repayingDebtId, setRepayingDebtId] = useState<string | null>(null);
  const [repaymentAmount, setRepaymentAmount] = useState<string>('');
  const [repaymentNote, setRepaymentNote] = useState<string>('');

  const loadQueueState = async () => {
    if (!user) return;
    try {
      const snap = await getTransferQueueSnapshot({
        agencyId: user.agencyId,
        isGlobal: isGlobalRole,
      });
      setQueueSnapshot(snap);
    } catch {
      // ignore
    }
  };

  const loadData = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [trfList, debtList, agList, snap] = await Promise.all([
        getAuthorizedTransfers(user),
        getAuthorizedDebts(user),
        getAgencies(),
        getTransferQueueSnapshot({
          agencyId: user.agencyId,
          isGlobal: isGlobalRole,
        }),
      ]);
      setTransfers(trfList);
      setDebts(debtList);
      setAgencies(agList);
      setQueueSnapshot(snap);
      if (!sourceAgencyId && (user.agencyId || agList[0]?.id)) {
        setSourceAgencyId(user.agencyId || agList[0]?.id || '');
      }
      if (!debtAgencyId && (user.agencyId || agList[0]?.id)) {
        setDebtAgencyId(user.agencyId || agList[0]?.id || '');
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [user?.uid, user?.agencyId]);

  useEffect(() => {
    if (!user) return;
    const unsubscribe = subscribeTransferQueue(() => {
      void loadQueueState();
      void getAuthorizedTransfers(user)
        .then(setTransfers)
        .catch(() => undefined);
    });
    const handleOnline = () => void loadQueueState();
    const handleOffline = () => void loadQueueState();
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      unsubscribe();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [user?.uid, user?.agencyId, isGlobalRole]);

  // Compte à rebours discret uniquement lorsqu'un backoff réseau est actif
  useEffect(() => {
    if (!queueSnapshot.nextRetryAt) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [queueSnapshot.nextRetryAt]);

  const queueByTransferId = useMemo(() => {
    const map = new Map<string, TransferQueueSnapshot['items'][number]>();
    for (const item of queueSnapshot.items) {
      map.set(item.transferId, item);
    }
    return map;
  }, [queueSnapshot.items]);

  const handleManualSync = async () => {
    setErrorMsg(null);
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg(
        'Connexion internet indisponible. Vos transferts restent enregistrés localement et seront envoyés dès le retour du réseau.'
      );
      return;
    }
    setManualSyncBusy(true);
    try {
      const result = await triggerSyncNow({ force: true });
      await loadData();
      if (result.errors > 0) {
        setErrorMsg(
          `Synchronisation partielle : ${result.processed} élément(s) envoyé(s), ${result.errors} en attente de nouvelle tentative.`
        );
      } else if (result.processed > 0) {
        setFeedback(`${result.processed} élément(s) synchronisé(s) avec succès.`);
        setTimeout(() => setFeedback(null), 3500);
      } else {
        setFeedback('File d’attente à jour.');
        setTimeout(() => setFeedback(null), 2500);
      }
    } finally {
      setManualSyncBusy(false);
    }
  };

  const handleRetryOneTransfer = async (transferId: string) => {
    setErrorMsg(null);
    try {
      await retryTransferSync(transferId, {
        triggerSync: () => triggerSyncNow({ force: true }),
      });
      await loadData();
      setFeedback('Nouvelle tentative de synchronisation lancée.');
      setTimeout(() => setFeedback(null), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Impossible de relancer ce transfert.');
    }
  };

  const handleRetryAllFailed = async () => {
    setErrorMsg(null);
    try {
      const count = await retryAllFailedTransfers({
        triggerSync: () => triggerSyncNow({ force: true }),
      });
      await loadData();
      if (count > 0) {
        setFeedback(`${count} transfert(s) remis en file d'attente.`);
        setTimeout(() => setFeedback(null), 3500);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Impossible de relancer la file.');
    }
  };

  const handleCancelQueued = async (transferId: string, reference: string) => {
    setErrorMsg(null);
    try {
      await cancelQueuedTransfer(transferId);
      await loadData();
      setFeedback(`Transfert local ${reference} retiré de la file d'attente.`);
      setTimeout(() => setFeedback(null), 3500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Annulation impossible.');
    }
  };

  const resolveAgencyName = (id: string): string => {
    const found = agencies.find((a) => a.id === id);
    return found ? `${found.name} (${found.code})` : id || 'Agence Centrale';
  };

  const hasFilters = useMemo(
    () => hasActiveTransferFilters(transferFilters),
    [transferFilters]
  );

  const filteredTransfers = useMemo(
    () =>
      filterTransfers(transfers, transferFilters, {
        referenceAgencyId: !isGlobalRole ? user?.agencyId || '' : '',
      }),
    [transfers, transferFilters, isGlobalRole, user?.agencyId]
  );

  const filteredSummary = useMemo(
    () => computeTransfersReportSummary(filteredTransfers),
    [filteredTransfers]
  );

  const canFilterDirection =
    !isGlobalRole
      ? Boolean(user?.agencyId)
      : transferFilters.agencyId !== 'all';

  const handleExportTransfersPdf = async () => {
    if (filteredTransfers.length === 0 || exportingPdf) return;
    setErrorMsg(null);
    setExportingPdf('all');
    try {
      const agencyLabel =
        transferFilters.agencyId !== 'all'
          ? resolveAgencyName(transferFilters.agencyId)
          : isGlobalRole
            ? 'Toutes les agences (Réseau)'
            : resolveAgencyName(user?.agencyId || '');
      const filterDescription = buildTransfersFilterDescription(transferFilters, {
        agencyNameResolver: resolveAgencyName,
      });
      const { filename } = await exportTransfersReportPdf(filteredTransfers, {
        user,
        agencyLabel,
        filterDescription,
      });
      setFeedback(`Rapport PDF téléchargé (${filteredTransfers.length} transfert(s)) : ${filename}`);
      setTimeout(() => setFeedback(null), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la génération du PDF.');
    } finally {
      setExportingPdf(null);
    }
  };

  const handleExportSingleTransferPdf = async (trf: LocalInterAgencyTransfer) => {
    if (exportingPdf) return;
    setErrorMsg(null);
    setExportingPdf(trf.id);
    try {
      const { filename } = await exportSingleTransferPdf(trf, { user });
      setFeedback(`Fiche PDF téléchargée : ${filename}`);
      setTimeout(() => setFeedback(null), 3500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la génération du PDF.');
    } finally {
      setExportingPdf(null);
    }
  };

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || submittingTransfer) return;
    setErrorMsg(null);
    setSubmittingTransfer(true);
    try {
      const srcId = isGlobalRole ? sourceAgencyId : user.agencyId || sourceAgencyId;
      if (!srcId || !targetAgencyId) {
        throw new Error('Veuillez sélectionner les agences source et destinataire.');
      }

      // Vérification biométrique pour autoriser le transfert de trésorerie
      await verifyBiometricIdentity({
        user,
        actionTitle: 'Transfert de Fonds Inter-Agences',
        actionDescription: `Autorisation de transfert de ${Number(trfAmount).toLocaleString('fr-FR')} ${trfCurrency} vers ${resolveAgencyName(targetAgencyId)}`,
      });

      const enrichedTrfReason =
        transferTypeCustomActive && transferTypeCustom.trim()
          ? appendCustomPrecision(trfReason, 'Nature transfert', transferTypeCustom)
          : trfReason;

      const created = await initiateInterAgencyTransfer(
        {
          transferType,
          sourceAgencyId: srcId,
          sourceAgencyName: resolveAgencyName(srcId),
          targetAgencyId,
          targetAgencyName: resolveAgencyName(targetAgencyId),
          amount: Number(trfAmount),
          currency: trfCurrency,
          operatorOrChannel: trfChannel.trim() || 'Convoyage Coffre / Guichet',
          reason: enrichedTrfReason,
          idempotencyKey: transferDraftKey,
        },
        user
      );
      setTrfAmount('');
      setTrfReason('');
      setTransferTypeCustomActive(false);
      setTransferTypeCustom('');
      setTransferDraftKey(`trf-req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      setShowTransferForm(false);

      const onlineNow = typeof navigator === 'undefined' || navigator.onLine;
      setFeedback(
        onlineNow
          ? `Transfert ${created.reference} enregistré et mis en file de synchronisation.`
          : `Transfert ${created.reference} enregistré localement (hors ligne). Il sera synchronisé automatiquement dès le retour de la connexion.`
      );
      setTimeout(() => setFeedback(null), 5000);
      await loadData();
      if (onlineNow) {
        void triggerSyncNow().then(() => loadData());
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur de transfert.');
    } finally {
      setSubmittingTransfer(false);
    }
  };

  const handleTransferAction = async (
    trfId: string,
    nextStatus: 'valide' | 'recu' | 'rejete'
  ) => {
    if (!user) return;
    setErrorMsg(null);
    try {
      await updateInterAgencyTransferStatus(trfId, nextStatus, user);
      const onlineNow = typeof navigator === 'undefined' || navigator.onLine;
      setFeedback(
        onlineNow
          ? `Statut du transfert mis à jour : ${nextStatus}.`
          : `Statut « ${nextStatus} » enregistré hors ligne. Synchronisation automatique au retour du réseau.`
      );
      setTimeout(() => setFeedback(null), 4000);
      await loadData();
      if (onlineNow) {
        void triggerSyncNow().then(() => loadData());
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action refusée.');
    }
  };

  const handleCreateDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setErrorMsg(null);
    try {
      const agId = isGlobalRole ? debtAgencyId : user.agencyId || debtAgencyId;
      const enrichedDebtReason =
        debtCategoryCustomActive && debtCategoryCustom.trim()
          ? appendCustomPrecision(debtReason, 'Catégorie débiteur', debtCategoryCustom)
          : debtReason;

      const created = await createDebtRecord(
        {
          category: debtCategory,
          debtorName,
          debtorPhone,
          agencyId: agId,
          agencyName: resolveAgencyName(agId),
          currency: debtCurrency,
          initialAmount: Number(debtAmount),
          reason: enrichedDebtReason,
          dueDate: new Date(debtDueDate).getTime(),
        },
        user
      );
      setDebtorName('');
      setDebtorPhone('');
      setDebtAmount('');
      setDebtReason('');
      setDebtCategoryCustomActive(false);
      setDebtCategoryCustom('');
      setShowDebtForm(false);
      setFeedback(`Dette ${created.reference} enregistrée.`);
      setTimeout(() => setFeedback(null), 3500);
      await loadData();
      void triggerSyncNow();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur création dette.');
    }
  };

  const handleRepayDebt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !repayingDebtId || !repaymentAmount) return;
    setErrorMsg(null);
    try {
      // Vérification biométrique pour encaisser et imputer un remboursement de dette
      await verifyBiometricIdentity({
        user,
        actionTitle: 'Encaissement Remboursement Dette',
        actionDescription: `Validation d'encaissement de ${Number(repaymentAmount).toLocaleString('fr-FR')} pour la créance`,
      });

      await recordDebtRepayment(
        repayingDebtId,
        Number(repaymentAmount),
        repaymentNote || 'Remboursement enregistré au guichet',
        user
      );
      setRepayingDebtId(null);
      setRepaymentAmount('');
      setRepaymentNote('');
      setFeedback('Remboursement imputé avec succès.');
      setTimeout(() => setFeedback(null), 3500);
      await loadData();
      void triggerSyncNow();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur remboursement.');
    }
  };

  const debtTotals = useMemo(() => {
    let usd = 0;
    let cdf = 0;
    for (const d of debts) {
      if (d.status !== 'rembourse') {
        if (d.currency === 'USD') usd += d.remainingAmount;
        if (d.currency === 'CDF') cdf += d.remainingAmount;
      }
    }
    return { usd, cdf };
  }, [debts]);

  return (
    <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-sm space-y-5">
      <div className="flex flex-col gap-3 border-b border-slate-100 dark:border-slate-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
            {mode === 'transfers' ? 'FLUX & CAISSE' : mode === 'debts' ? 'ENGAGEMENTS' : 'TRÉSORERIE RÉSEAU'}
          </p>
          <h2 className="mt-0.5 text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            {mode === 'transfers'
              ? 'Transferts'
              : mode === 'debts'
                ? 'Dettes & Créances'
                : 'Transferts & Trésorerie'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {mode === 'transfers'
              ? 'Mouvements de fonds inter-succursales (espèces, virtuel et ravitaillements).'
              : mode === 'debts'
                ? 'Suivi des dettes clients, agents et entreprise, échéances et remboursements.'
                : 'Mouvements de fonds inter-succursales, ravitaillements et recouvrement des créances.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === 'both' && (
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
              <button
                type="button"
                onClick={() => setActiveTab('transfers')}
                className={`whitespace-nowrap shrink-0 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  activeTab === 'transfers'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                Transferts ({transfers.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('debts')}
                className={`whitespace-nowrap shrink-0 flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                  activeTab === 'debts'
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950'
                }`}
              >
                <Scale className="h-3.5 w-3.5" />
                Dettes & Créances ({debts.filter((d) => d.status !== 'rembourse').length})
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={loadData}
            className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            aria-label="Actualiser"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 dark:border-slate-700 p-2 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Fermer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs font-semibold text-emerald-900 dark:text-emerald-300 flex items-center justify-between">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs font-semibold text-red-800 dark:text-red-300 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ONGLET 1 : TRANSFERTS INTER-AGENCES */}
      {activeTab === 'transfers' && (
        <div className="space-y-4">
          {/* Bandeau d'état réseau & file d'attente de synchronisation */}
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs transition ${
              queueSnapshot.connectionState === 'offline'
                ? 'border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 text-amber-950 dark:text-amber-200'
                : queueSnapshot.connectionState === 'unstable' || queueSnapshot.failedCount > 0
                  ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/80 dark:bg-rose-950/40 text-rose-950 dark:text-rose-200'
                  : queueSnapshot.totalUnsynced > 0
                    ? 'border-blue-200 dark:border-blue-900/70 bg-blue-50/80 dark:bg-blue-950/40 text-blue-950 dark:text-blue-200'
                    : 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {queueSnapshot.connectionState === 'offline' ? (
                  <WifiOff className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                ) : queueSnapshot.connectionState === 'unstable' ? (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                ) : (
                  <Wifi className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                )}
                <div className="min-w-0">
                  <span className="font-bold">
                    {queueSnapshot.connectionState === 'offline'
                      ? 'Hors ligne — Enregistrement local actif'
                      : queueSnapshot.connectionState === 'unstable'
                        ? 'Connexion instable — Nouvelles tentatives automatiques'
                        : 'En ligne — Synchronisation temps réel'}
                  </span>
                  <span className="ml-2 text-[11px] opacity-85">
                    {queueSnapshot.totalUnsynced === 0
                      ? queueSnapshot.lastSyncAt
                        ? `Tous les transferts sont synchronisés (${new Date(queueSnapshot.lastSyncAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })})`
                        : 'Aucun transfert en attente'
                      : `${queueSnapshot.pendingCount + queueSnapshot.processingCount} en attente${
                          queueSnapshot.failedCount > 0 ? ` · ${queueSnapshot.failedCount} en échec` : ''
                        }${
                          queueSnapshot.nextRetryAt
                            ? ` · prochain essai ${formatRetryCountdown(queueSnapshot.nextRetryAt, nowTick) ?? 'imminent'}`
                            : ''
                        }`}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {queueSnapshot.failedCount > 0 && (
                  <button
                    type="button"
                    onClick={handleRetryAllFailed}
                    disabled={!queueSnapshot.isOnline || manualSyncBusy}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Réessayer ({queueSnapshot.failedCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleManualSync}
                  disabled={manualSyncBusy || queueSnapshot.isSyncing}
                  className="inline-flex items-center gap-1 rounded-lg border border-current/20 bg-white/80 dark:bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-bold hover:bg-white dark:hover:bg-slate-900 disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${manualSyncBusy || queueSnapshot.isSyncing ? 'animate-spin' : ''}`}
                  />
                  {manualSyncBusy || queueSnapshot.isSyncing ? 'Synchro...' : 'Synchroniser'}
                </button>
                {queueSnapshot.items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowQueueDetails((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-current/20 bg-white/60 dark:bg-slate-900/50 px-2.5 py-1.5 text-[11px] font-bold hover:bg-white dark:hover:bg-slate-900"
                  >
                    <span>File ({queueSnapshot.items.length})</span>
                    {showQueueDetails ? (
                      <ChevronUp className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </button>
                )}
              </div>
            </div>

            {showQueueDetails && queueSnapshot.items.length > 0 && (
              <div className="mt-3 space-y-2 border-t border-current/15 pt-2.5">
                {queueSnapshot.items.map((item) => {
                  const countdown = formatRetryCountdown(item.nextRetryAt, nowTick);
                  return (
                    <div
                      key={`${item.transferId}-${item.queueItemId}`}
                      className="flex flex-col gap-2 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-800 dark:text-slate-100 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold text-blue-700 dark:text-blue-300">
                            {item.reference}
                          </span>
                          <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:text-slate-300">
                            {item.operation === 'create' ? 'Création' : item.operation === 'update' ? 'Mise à jour' : 'Suppression'}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              item.status === 'failed'
                                ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                : item.status === 'processing'
                                  ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                                  : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {item.status === 'failed'
                              ? 'Échec'
                              : item.status === 'processing'
                                ? 'Envoi en cours'
                                : `En attente${countdown ? ` (${countdown})` : ''}`}
                          </span>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                            Essai {item.attempts}/{item.maxAttempts}
                          </span>
                        </div>
                        {item.amount !== null && item.currency && (
                          <p className="text-[11px] font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                            {item.amount.toLocaleString('fr-FR')} {item.currency}
                            {item.sourceAgencyName && item.targetAgencyName
                              ? ` · ${item.sourceAgencyName} → ${item.targetAgencyName}`
                              : ''}
                          </p>
                        )}
                        {item.lastError && (
                          <p className="text-[11px] text-rose-700 dark:text-rose-300">
                            {item.errorKind === 'network' ? 'Réseau : ' : 'Erreur : '}
                            {item.lastError}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {item.canRetry && (
                          <button
                            type="button"
                            onClick={() => handleRetryOneTransfer(item.transferId)}
                            className="inline-flex items-center gap-1 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-2 py-1 text-[11px] font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Réessayer
                          </button>
                        )}
                        {item.canCancel && (
                          <button
                            type="button"
                            onClick={() => handleCancelQueued(item.transferId, item.reference)}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-2 py-1 text-[11px] font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                          >
                            <Trash2 className="h-3 w-3" />
                            Annuler
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Traçabilité complète des transferts d'espèces, monnaie virtuelle et ravitaillements entre agences (stockés hors ligne si nécessaire).
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportTransfersPdf}
                disabled={filteredTransfers.length === 0 || exportingPdf !== null}
                title="Exporter uniquement les transferts affichés selon les filtres actifs"
                className="flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
              >
                <FileDown className="h-3.5 w-3.5" />
                {exportingPdf === 'all'
                  ? 'Génération...'
                  : hasFilters
                    ? `Rapport PDF (${filteredTransfers.length})`
                    : 'Rapport PDF'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const { fileName, rowCount } = exportTransfersCsv(filteredTransfers, {
                    agencyLabel: user?.agencyId || 'global',
                  });
                  setFeedback(`Export CSV/Excel téléchargé (${rowCount} transfert(s)) : ${fileName}`);
                }}
                disabled={filteredTransfers.length === 0}
                title="Exporter en CSV compatible Excel (UTF-8, USD et CDF séparés)"
                className="flex items-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 disabled:opacity-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                {hasFilters ? `CSV / Excel (${filteredTransfers.length})` : 'CSV / Excel'}
              </button>
              <button
                type="button"
                onClick={() => setShowTransferForm((v) => !v)}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500"
              >
                <Plus className="h-3.5 w-3.5" />
                {showTransferForm ? 'Fermer' : 'Initier un Transfert'}
              </button>
            </div>
          </div>

          {showTransferForm && (
            <form
              onSubmit={handleCreateTransfer}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-4 space-y-3.5"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <SelectWithOther
                    label="Nature du transfert"
                    value={transferType}
                    onChange={(val) =>
                      setTransferType(val as LocalInterAgencyTransfer['transferType'])
                    }
                    options={[
                      { value: 'argent_physique', label: 'Argent Physique (Caisse/Coffre)' },
                      { value: 'argent_virtuel', label: 'Argent Virtuel (Flotte Mobile Money)' },
                      { value: 'ravitaillement', label: 'Ravitaillement Trésorerie' },
                    ]}
                    mode="enum"
                    customActive={transferTypeCustomActive}
                    onCustomActiveChange={setTransferTypeCustomActive}
                    customValue={transferTypeCustom}
                    onCustomValueChange={setTransferTypeCustom}
                    otherButtonLabel="+"
                    otherPlaceholder="Précisez la nature du transfert (ex: Dépôt bancaire, avance)..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Agence Source (Émettrice)
                  </label>
                  <select
                    value={isGlobalRole ? sourceAgencyId : user?.agencyId || sourceAgencyId}
                    disabled={!isGlobalRole && Boolean(user?.agencyId)}
                    onChange={(e) => setSourceAgencyId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white disabled:bg-slate-100 dark:disabled:bg-slate-800"
                  >
                    <option value="">Sélectionner l'agence source</option>
                    {agencies.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Agence Destinataire (Bénéficiaire)
                  </label>
                  <select
                    required
                    value={targetAgencyId}
                    onChange={(e) => setTargetAgencyId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white"
                  >
                    <option value="">Sélectionner l'agence cible</option>
                    {agencies.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Montant
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={trfAmount}
                    onChange={(e) => setTrfAmount(e.target.value)}
                    placeholder="Ex: 5000"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold tabular-nums text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Devise
                  </label>
                  <select
                    value={trfCurrency}
                    onChange={(e) => setTrfCurrency(e.target.value as 'USD' | 'CDF')}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    <option value="USD">USD ($)</option>
                    <option value="CDF">CDF (Franc Congolais)</option>
                  </select>
                </div>
                <div>
                  <SelectWithOther
                    label="Canal / Opérateur"
                    value={trfChannel}
                    onChange={setTrfChannel}
                    options={[
                      { value: 'Convoyage Coffre / Guichet', label: 'Convoyage Coffre / Guichet' },
                      { value: 'Vodacom M-Pesa', label: 'Vodacom M-Pesa' },
                      { value: 'Airtel Money', label: 'Airtel Money' },
                      { value: 'Orange Money', label: 'Orange Money' },
                      { value: 'Virement / Dépôt Bancaire', label: 'Virement / Dépôt Bancaire' },
                    ]}
                    mode="free"
                    otherButtonLabel="Autre (+)"
                    otherPlaceholder="Ex: Coursier interne, EquityBCDC, Rawbank..."
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Motif justificatif
                </label>
                <input
                  type="text"
                  required
                  value={trfReason}
                  onChange={(e) => setTrfReason(e.target.value)}
                  placeholder="Ex: Ravitaillement liquidités guichet principal..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTransferForm(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={submittingTransfer}
                  className="rounded-lg bg-slate-900 dark:bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-slate-800 dark:hover:bg-emerald-500 disabled:opacity-60"
                >
                  {submittingTransfer
                    ? 'Enregistrement...'
                    : queueSnapshot.isOnline
                      ? 'Enregistrer le transfert'
                      : 'Enregistrer hors ligne'}
                </button>
              </div>
            </form>
          )}

          {/* Barre de filtres & synthèse dynamique (devises strictement séparées) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <Filter className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                <span>Filtres & vue quotidienne</span>
                {hasFilters && (
                  <span className="rounded-md bg-amber-100 dark:bg-amber-950/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300 normal-case tracking-normal">
                    {filteredTransfers.length} / {transfers.length}
                  </span>
                )}
              </div>
              {hasFilters && (
                <button
                  type="button"
                  onClick={() => setTransferFilters(DEFAULT_TRANSFER_FILTERS)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70"
                >
                  <X className="h-3 w-3" />
                  Réinitialiser
                </button>
              )}
            </div>

            {/* Raccourcis de période */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'Tout' },
                  { id: 'today', label: "Aujourd'hui" },
                  { id: 'yesterday', label: 'Hier' },
                  { id: 'week', label: 'Cette semaine' },
                  { id: 'month', label: 'Ce mois' },
                  { id: 'custom', label: 'Personnalisée' },
                ] as { id: TransferPeriodPreset; label: string }[]
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    setTransferFilters((prev) => ({
                      ...prev,
                      period: preset.id,
                      ...(preset.id !== 'custom' ? { dateFrom: '', dateTo: '' } : {}),
                    }))
                  }
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                    transferFilters.period === preset.id
                      ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950'
                      : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {preset.id === 'custom' && <Calendar className="h-3 w-3" />}
                  {preset.label}
                </button>
              ))}
            </div>

            {transferFilters.period === 'custom' && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 max-w-md">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-0.5">
                    Du
                  </label>
                  <input
                    type="date"
                    value={transferFilters.dateFrom}
                    onChange={(e) =>
                      setTransferFilters((prev) => ({ ...prev, dateFrom: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs tabular-nums text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 mb-0.5">
                    Au
                  </label>
                  <input
                    type="date"
                    value={transferFilters.dateTo}
                    onChange={(e) =>
                      setTransferFilters((prev) => ({ ...prev, dateTo: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs tabular-nums text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            )}

            {/* Filtres combinés */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <select
                aria-label="Filtrer par statut"
                value={transferFilters.status}
                onChange={(e) =>
                  setTransferFilters((prev) => ({
                    ...prev,
                    status: e.target.value as TransferStatusFilter,
                  }))
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
              >
                <option value="all">Tous statuts</option>
                <option value="en_attente_validation">En attente validation</option>
                <option value="valide">Validé</option>
                <option value="recu">Reçu</option>
                <option value="rejete">Rejeté</option>
              </select>

              <select
                aria-label="Filtrer par devise"
                value={transferFilters.currency}
                onChange={(e) =>
                  setTransferFilters((prev) => ({
                    ...prev,
                    currency: e.target.value as TransferCurrencyFilter,
                  }))
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
              >
                <option value="all">Toutes devises</option>
                <option value="USD">USD ($)</option>
                <option value="CDF">CDF</option>
              </select>

              <select
                aria-label="Filtrer par nature"
                value={transferFilters.transferType}
                onChange={(e) =>
                  setTransferFilters((prev) => ({
                    ...prev,
                    transferType: e.target.value as TransferTypeFilter,
                  }))
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
              >
                <option value="all">Toutes natures</option>
                <option value="argent_physique">Argent physique</option>
                <option value="argent_virtuel">Argent virtuel</option>
                <option value="ravitaillement">Ravitaillement</option>
              </select>

              {isGlobalRole && (
                <select
                  aria-label="Filtrer par agence"
                  value={transferFilters.agencyId}
                  onChange={(e) =>
                    setTransferFilters((prev) => ({
                      ...prev,
                      agencyId: e.target.value,
                      direction: e.target.value === 'all' ? 'all' : prev.direction,
                    }))
                  }
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
                >
                  <option value="all">Toutes agences</option>
                  {agencies.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.code})
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Filtrer par sens"
                value={canFilterDirection ? transferFilters.direction : 'all'}
                disabled={!canFilterDirection}
                title={
                  canFilterDirection
                    ? 'Filtrer les transferts sortants ou entrants'
                    : 'Sélectionnez une agence pour filtrer par sens'
                }
                onChange={(e) =>
                  setTransferFilters((prev) => ({
                    ...prev,
                    direction: e.target.value as TransferDirectionFilter,
                  }))
                }
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-50"
              >
                <option value="all">Tous sens</option>
                <option value="outgoing">Sortants (envoyés)</option>
                <option value="incoming">Entrants (reçus)</option>
              </select>

              <div className={`relative ${isGlobalRole ? 'col-span-2 sm:col-span-1' : 'col-span-2'}`}>
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={transferFilters.search}
                  onChange={(e) =>
                    setTransferFilters((prev) => ({ ...prev, search: e.target.value }))
                  }
                  placeholder="Réf, motif, agent..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-2.5 py-1.5 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {/* Synthèse chiffrée de la sélection (USD et CDF strictement séparés) */}
            <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-2">
                <p className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                  Volume filtré
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                  {filteredSummary.totalCount} transfert{filteredSummary.totalCount > 1 ? 's' : ''}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {filteredSummary.receivedCount} reçu(s) · {filteredSummary.pendingCount + filteredSummary.validatedCount} en cours · {filteredSummary.rejectedCount} rejeté(s)
                </p>
              </div>

              <div className="rounded-lg border border-emerald-200/80 dark:border-emerald-900/60 bg-white dark:bg-slate-900 px-3 py-2">
                <p className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
                  Total USD (séparé)
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-emerald-900 dark:text-emerald-200">
                  {filteredSummary.totalUSD.toLocaleString('fr-FR', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{' '}
                  USD
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Reçu :{' '}
                  {filteredSummary.receivedUSD.toLocaleString('fr-FR', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}{' '}
                  USD
                </p>
              </div>

              <div className="rounded-lg border border-blue-200/80 dark:border-blue-900/60 bg-white dark:bg-slate-900 px-3 py-2">
                <p className="text-[10px] font-bold uppercase text-blue-700 dark:text-blue-400">
                  Total CDF (séparé)
                </p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-blue-900 dark:text-blue-200">
                  {filteredSummary.totalCDF.toLocaleString('fr-FR', {
                    maximumFractionDigits: 0,
                  })}{' '}
                  CDF
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Reçu :{' '}
                  {filteredSummary.receivedCDF.toLocaleString('fr-FR', {
                    maximumFractionDigits: 0,
                  })}{' '}
                  CDF
                </p>
              </div>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredTransfers.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {transfers.length === 0
                    ? 'Aucun transfert inter-agences enregistré.'
                    : 'Aucun transfert ne correspond aux filtres sélectionnés.'}
                </p>
                {transfers.length > 0 && hasFilters && (
                  <button
                    type="button"
                    onClick={() => setTransferFilters(DEFAULT_TRANSFER_FILTERS)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                    Afficher tous les transferts ({transfers.length})
                  </button>
                )}
              </div>
            ) : (
              filteredTransfers.map((trf) => (
                <div
                  key={trf.id}
                  className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded-md">
                        {trf.reference}
                      </span>
                      <span className="rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 font-semibold uppercase text-[10px]">
                        {trf.transferType.replace('_', ' ')}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          trf.status === 'recu'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : trf.status === 'valide'
                              ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                              : trf.status === 'rejete'
                                ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
                                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {trf.status.replace(/_/g, ' ')}
                      </span>
                      {(() => {
                        const qItem = queueByTransferId.get(trf.id);
                        if (qItem?.status === 'failed' || trf.syncStatus === 'error') {
                          return (
                            <span
                              title={qItem?.lastError || trf.syncError || 'Échec de synchronisation'}
                              className="inline-flex items-center gap-1 rounded-md bg-rose-100 dark:bg-rose-950/60 px-2 py-0.5 text-[10px] font-bold text-rose-800 dark:text-rose-300"
                            >
                              <AlertTriangle className="h-3 w-3" />
                              Échec synchro
                            </span>
                          );
                        }
                        if (qItem?.status === 'processing') {
                          return (
                            <span className="inline-flex items-center gap-1 rounded-md bg-blue-100 dark:bg-blue-950/60 px-2 py-0.5 text-[10px] font-bold text-blue-800 dark:text-blue-300">
                              <RefreshCw className="h-3 w-3 animate-spin" />
                              Synchronisation...
                            </span>
                          );
                        }
                        if (qItem || trf.syncStatus === 'pending') {
                          return (
                            <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 dark:bg-amber-950/60 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                              <CloudOff className="h-3 w-3" />
                              En attente synchro
                            </span>
                          );
                        }
                        return null;
                      })()}
                    </div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                      {trf.amount.toLocaleString('fr-FR')} {trf.currency} •{' '}
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {trf.sourceAgencyName} → {trf.targetAgencyName}
                      </span>
                    </p>
                    <p className="text-slate-600 dark:text-slate-300">{trf.reason}</p>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] tabular-nums text-slate-400">
                      <ActorBadge
                        uid={trf.initiatedBy}
                        name={trf.initiatedByName}
                        prefixLabel="Initié par"
                        size="xxs"
                        maxNameLength={18}
                        className="text-slate-600 dark:text-slate-300"
                      />
                      <span>le {new Date(trf.createdAt).toLocaleString('fr-FR')}</span>
                      {trf.validatedByName && (
                        <ActorBadge
                          uid={trf.validatedBy}
                          name={trf.validatedByName}
                          prefixLabel="· Validé par"
                          size="xxs"
                          maxNameLength={18}
                        />
                      )}
                      {trf.receivedByName && (
                        <ActorBadge
                          uid={trf.receivedBy}
                          name={trf.receivedByName}
                          prefixLabel="· Reçu par"
                          size="xxs"
                          maxNameLength={18}
                        />
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleExportSingleTransferPdf(trf)}
                      disabled={exportingPdf !== null}
                      title={`Télécharger la fiche PDF ${trf.reference}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
                    >
                      <FileDown className="h-3.5 w-3.5" />
                      {exportingPdf === trf.id ? '...' : 'PDF'}
                    </button>
                    {(queueByTransferId.get(trf.id)?.status === 'failed' ||
                      trf.syncStatus === 'error') && (
                      <button
                        type="button"
                        onClick={() => handleRetryOneTransfer(trf.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-2.5 py-1.5 font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Réessayer synchro
                      </button>
                    )}
                    {trf.status === 'en_attente_validation' && isGlobalRole && (
                      <button
                        type="button"
                        onClick={() => handleTransferAction(trf.id, 'valide')}
                        className="rounded-lg bg-blue-600 px-3 py-1.5 font-bold text-white hover:bg-blue-500"
                      >
                        Valider (DG)
                      </button>
                    )}
                    {(trf.status === 'valide' || trf.status === 'en_attente_validation') &&
                      (isGlobalRole || user?.agencyId === trf.targetAgencyId) && (
                        <button
                          type="button"
                          onClick={() => handleTransferAction(trf.id, 'recu')}
                          className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white hover:bg-emerald-500"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Confirmer Réception
                        </button>
                      )}
                    {trf.status === 'en_attente_validation' && isGlobalRole && (
                      <button
                        type="button"
                        onClick={() => handleTransferAction(trf.id, 'rejete')}
                        className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-1.5 font-bold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950"
                      >
                        Rejeter
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ONGLET 2 : SUIVI DES DETTES & REMBOURSEMENTS */}
      {activeTab === 'debts' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-3.5">
              <span className="text-[11px] font-bold uppercase text-amber-800 dark:text-amber-300">
                Encours Total USD à recouvrer
              </span>
              <p className="mt-1 text-lg font-bold tabular-nums text-amber-950 dark:text-amber-100">
                ${debtTotals.usd.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
              </p>
            </div>
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-3.5">
              <span className="text-[11px] font-bold uppercase text-amber-800 dark:text-amber-300">
                Encours Total CDF à recouvrer
              </span>
              <p className="mt-1 text-lg font-bold tabular-nums text-amber-950 dark:text-amber-100">
                {debtTotals.cdf.toLocaleString('fr-FR')} CDF
              </p>
            </div>
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => setShowDebtForm((v) => !v)}
                className="flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 dark:hover:bg-emerald-500"
              >
                <Plus className="h-3.5 w-3.5" />
                {showDebtForm ? 'Fermer' : 'Enregistrer une Dette / Créance'}
              </button>
            </div>
          </div>

          {showDebtForm && (
            <form
              onSubmit={handleCreateDebt}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-4 space-y-3"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <SelectWithOther
                    label="Catégorie de débiteur"
                    value={debtCategory}
                    onChange={(val) => setDebtCategory(val as LocalDebt['category'])}
                    options={[
                      { value: 'client', label: 'Client / Abonné' },
                      { value: 'agent', label: 'Agent (Manquant caisse / Avance)' },
                      { value: 'entreprise', label: 'Partenaire / Entreprise' },
                    ]}
                    mode="enum"
                    customActive={debtCategoryCustomActive}
                    onCustomActiveChange={setDebtCategoryCustomActive}
                    customValue={debtCategoryCustom}
                    onCustomValueChange={setDebtCategoryCustom}
                    otherButtonLabel="+"
                    otherPlaceholder="Précisez la catégorie (ex: Fournisseur, prestataire, tiers)..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Nom complet du débiteur
                  </label>
                  <input
                    type="text"
                    required
                    value={debtorName}
                    onChange={(e) => setDebtorName(e.target.value)}
                    placeholder="Nom du client, agent ou société"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Téléphone
                  </label>
                  <input
                    type="text"
                    value={debtorPhone}
                    onChange={(e) => setDebtorPhone(e.target.value)}
                    placeholder="+243..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs tabular-nums text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Montant initial
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={debtAmount}
                    onChange={(e) => setDebtAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold tabular-nums text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Devise
                  </label>
                  <select
                    value={debtCurrency}
                    onChange={(e) => setDebtCurrency(e.target.value as 'USD' | 'CDF')}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    <option value="USD">USD ($)</option>
                    <option value="CDF">CDF</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Échéance
                  </label>
                  <input
                    type="date"
                    required
                    value={debtDueDate}
                    onChange={(e) => setDebtDueDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs tabular-nums text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Agence de rattachement
                  </label>
                  <select
                    value={isGlobalRole ? debtAgencyId : user?.agencyId || debtAgencyId}
                    disabled={!isGlobalRole && Boolean(user?.agencyId)}
                    onChange={(e) => setDebtAgencyId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white disabled:bg-slate-100 dark:disabled:bg-slate-800"
                  >
                    {agencies.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <input
                type="text"
                required
                value={debtReason}
                onChange={(e) => setDebtReason(e.target.value)}
                placeholder="Motif de la dette ou référence d'opération..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowDebtForm(false)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
                >
                  Enregistrer la Dette
                </button>
              </div>
            </form>
          )}

          {/* Modal / Formulaire de remboursement partiel ou total */}
          {repayingDebtId && (
            <form
              onSubmit={handleRepayDebt}
              className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/30 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-emerald-950 dark:text-emerald-200">
                  Enregistrer un remboursement (partiel ou total)
                </h4>
                <button type="button" onClick={() => setRepayingDebtId(null)}>
                  <X className="h-4 w-4 text-emerald-800 dark:text-emerald-300" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={repaymentAmount}
                  onChange={(e) => setRepaymentAmount(e.target.value)}
                  placeholder="Montant encaissé"
                  className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold tabular-nums text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  value={repaymentNote}
                  onChange={(e) => setRepaymentNote(e.target.value)}
                  placeholder="Référence reçu / Observation"
                  className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-600"
                >
                  Valider l'encaissement
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {debts.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucune dette ou créance enregistrée.
              </p>
            ) : (
              debts.map((d) => (
                <div
                  key={d.id}
                  className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
                        {d.reference}
                      </span>
                      <span className="rounded-md bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 font-bold uppercase text-[10px] text-blue-700 dark:text-blue-300">
                        {d.category}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          d.status === 'rembourse'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : d.status === 'en_retard'
                              ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
                              : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {d.status.replace('_', ' ')}
                      </span>
                      <span className="text-[11px] text-slate-400">• {d.agencyName}</span>
                    </div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      {d.debtorName}{' '}
                      <span className="font-normal text-slate-500 dark:text-slate-400">
                        — Reste à payer :{' '}
                        <strong className="text-amber-700 dark:text-amber-400 tabular-nums">
                          {d.remainingAmount.toLocaleString('fr-FR')} {d.currency}
                        </strong>{' '}
                        (sur <span className="tabular-nums">{d.initialAmount.toLocaleString('fr-FR')} {d.currency}</span>)
                      </span>
                    </p>
                    <p className="text-slate-600 dark:text-slate-300">{d.reason}</p>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] tabular-nums text-slate-400">
                      <span>
                        Échéance : {new Date(d.dueDate).toLocaleDateString('fr-FR')} •{' '}
                        {d.repayments?.length || 0} remboursement(s) enregistré(s)
                      </span>
                      <ActorBadge
                        uid={d.createdBy}
                        name={d.createdByName}
                        prefixLabel="· Enregistré par"
                        size="xxs"
                        maxNameLength={16}
                      />
                    </div>
                  </div>

                  {d.status !== 'rembourse' && (
                    <button
                      type="button"
                      onClick={() => {
                        setRepayingDebtId(d.id);
                        setRepaymentAmount(String(d.remainingAmount));
                      }}
                      className="rounded-lg bg-slate-900 dark:bg-slate-100 px-3.5 py-2 text-xs font-bold text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white shrink-0"
                    >
                      Enregistrer Remboursement
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
