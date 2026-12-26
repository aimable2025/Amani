import {
  AlertTriangle,
  Building2,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Download,
  Eye,
  FileImage,
  FileText,
  Filter,
  History,
  Loader2,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Share2,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { CashSessionStepper } from '../../../components/common/InternalControlStepper';
import ActorBadge from '../../../components/common/ActorBadge';
import OfficialLogo from '../../../components/common/OfficialLogo';
import UserAvatar from '../../../components/common/UserAvatar';
import type { LocalCashSession } from '../../../lib/db';
import { SelectWithOther } from '../../../components/common/FormChoiceControls';
import { formatCompactUserName } from '../../../utils/userNameFormat';
import {
  CONTROL_SEVERITY_STYLES,
  evaluateCashSessionControlState,
} from '../../../utils/internalControlVisuals';
import type {
  BilletageCurrency,
  BilletageLine,
  BilletageRecord,
} from '../../../types/billetage';
import {
  calculateBilletage,
  createBilletage,
  getAllBilletages,
  validateBilletage,
} from '../../../services/BilletageService';
import { exportBilletagePdf } from '../../../services/PdfExportService';
import {
  closeCashSession,
  computeSessionTheoreticalBalance,
  getAuthorizedCashSessions,
  openCashSession,
  validateCashSession,
  type SessionTheoreticalSummary,
} from '../../../services/CashSessionService';
import { getAgencies, type Agency } from '../../../services/AgencyService';
import { getAllSystemUsers, type ManagedUser } from '../../../services/SystemUserService';
import { verifyBiometricIdentity } from '../../../services/BiometricAuthService';

interface BilletageModuleProps {
  onClose?: () => void;
}

interface DenominationRow {
  id: string;
  value: number;
  quantity: number | null;
}

type AdjustmentMode = 'add' | 'remove';

interface AdjustmentState {
  mode: AdjustmentMode;
  rowId: string;
  denomination: number;
  quantity: string;
}

type GapStatusCode =
  | 'EQUILIBRE'
  | 'MANQUANT'
  | 'EXCEDENT';

interface GapStatus {
  status: GapStatusCode;
  label: string;
  amount: number;
}

interface GapHistoryEntry {
  id: string;
  montantAttendu: number;
  montantCompte: number;
  ecart: number;
  statut: GapStatusCode;
  devise: BilletageCurrency;
  auteur: string;
  date: string;
}

const USD_DENOMINATIONS: readonly number[] = [
  100,
  50,
  20,
  10,
  5,
  1,
];

const CDF_STORAGE_KEY = 'ets-amani-billetage-cdf-denominations';
const DEFAULT_CDF_DENOMINATIONS: number[] = [
  20000,
  10000,
  5000,
  1000,
  500,
  200,
  100,
  50,
];

const ADJUSTMENT_STORAGE_KEY = 'ets-amani-billetage-quick-adjustment';
const GAP_HISTORY_STORAGE_KEY = 'ets-amani-billetage-gap-history';

function generateLocalId(value: number): string {
  return `denomination_${value}`;
}

function readCdfDenominations(): number[] {
  if (typeof window === 'undefined') {
    return [...DEFAULT_CDF_DENOMINATIONS];
  }
  try {
    const raw = window.localStorage.getItem(CDF_STORAGE_KEY);
    if (!raw) {
      return [...DEFAULT_CDF_DENOMINATIONS];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [...DEFAULT_CDF_DENOMINATIONS];
    }
    const values = parsed
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0 && value !== 2000);
    const uniqueValues = Array.from(new Set(values)).sort((a, b) => b - a);
    return uniqueValues.length > 0 ? uniqueValues : [...DEFAULT_CDF_DENOMINATIONS];
  } catch {
    return [...DEFAULT_CDF_DENOMINATIONS];
  }
}

function readAdjustmentSetting(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  try {
    const value = window.localStorage.getItem(ADJUSTMENT_STORAGE_KEY);
    if (value === null) {
      return true;
    }
    return value === 'true';
  } catch {
    return true;
  }
}

function readGapHistory(): GapHistoryEntry[] {
  if (typeof window === 'undefined') {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(GAP_HISTORY_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed;
  } catch {
    return [];
  }
}

function formatMoney(amount: number, _currency: BilletageCurrency): string {
  return new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

function createRows(values: readonly number[]): DenominationRow[] {
  return values.map((value) => ({
    id: generateLocalId(value),
    value,
    quantity: null,
  }));
}

function copyText(text: string): Promise<void> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const successful = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (successful) {
        resolve();
      } else {
        reject(new Error('Copie impossible.'));
      }
    } catch (copyError) {
      reject(copyError);
    }
  });
}

function getAuthorLabel(user: unknown): string {
  const candidate = user as {
    displayName?: unknown;
    name?: unknown;
    email?: unknown;
    uid?: unknown;
  };
  if (typeof candidate.displayName === 'string' && candidate.displayName.trim()) {
    return candidate.displayName.trim();
  }
  if (typeof candidate.email === 'string' && candidate.email.trim()) {
    return candidate.email.trim();
  }
  return 'Utilisateur';
}

function formatDateTime(date: string): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(date));
  } catch {
    return date;
  }
}

export default function BilletageModule({ onClose }: BilletageModuleProps) {
  const { user, hasPermission } = useAuth();
  const [currency, setCurrency] = useState<BilletageCurrency>('USD');
  const [cdfDenominations, setCdfDenominations] = useState<number[]>(readCdfDenominations);
  const [usdRows, setUsdRows] = useState<DenominationRow[]>(() =>
    createRows(USD_DENOMINATIONS)
  );
  const [cdfRows, setCdfRows] = useState<DenominationRow[]>(() =>
    createRows(readCdfDenominations())
  );
  const [expectedAmount, setExpectedAmount] = useState<string>('');
  const [showCdfSettings, setShowCdfSettings] = useState(false);
  const [cdfInput, setCdfInput] = useState<string>('');
  const [showBusiness, setShowBusiness] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [adjustmentEnabled, setAdjustmentEnabled] = useState<boolean>(readAdjustmentSetting);
  const [adjustment, setAdjustment] = useState<AdjustmentState | null>(null);
  const [showAdjustmentSettings, setShowAdjustmentSettings] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [gapHistory, setGapHistory] = useState<GapHistoryEntry[]>(readGapHistory);
  const [showExportOptions, setShowExportOptions] = useState(false);

  // Supervision mode state
  const [activeModuleMode, setActiveModuleMode] = useState<'calculator' | 'supervision' | 'sessions'>('calculator');
  const [recordedBilletages, setRecordedBilletages] = useState<BilletageRecord[]>([]);
  const [cashSessions, setCashSessions] = useState<LocalCashSession[]>([]);
  const [sessionTheoreticals, setSessionTheoreticals] = useState<Record<string, SessionTheoreticalSummary>>({});
  const [agenciesList, setAgenciesList] = useState<Agency[]>([]);
  const [systemUsersList, setSystemUsersList] = useState<ManagedUser[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [filterCurrency, setFilterCurrency] = useState<'all' | 'USD' | 'CDF'>('all');
  const [filterAgency, setFilterAgency] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [detailBilletage, setDetailBilletage] = useState<BilletageRecord | null>(null);
  const [validatingId, setValidatingId] = useState<string | null>(null);

  // Formulaire ouverture / fermeture session de caisse
  const [openAgencyId, setOpenAgencyId] = useState<string>(user?.agencyId || 'agence-centrale');
  const [openCurrency, setOpenCurrency] = useState<'USD' | 'CDF'>('USD');
  const [openBalanceInput, setOpenBalanceInput] = useState<string>('0');
  const [openNotes, setOpenNotes] = useState<string>('');
  const [sessionBusyId, setSessionBusyId] = useState<string | null>(null);
  const [closingSessionId, setClosingSessionId] = useState<string | null>(null);
  const [countedClosingInput, setCountedClosingInput] = useState<string>('');
  const [varianceJustificationInput, setVarianceJustificationInput] = useState<string>('');

  const loadBilletageHistory = async () => {
    setLoadingHistory(true);
    try {
      const [records, ags, usrs, sessions] = await Promise.all([
        getAllBilletages(),
        getAgencies().catch(() => []),
        getAllSystemUsers().catch(() => []),
        getAuthorizedCashSessions(user).catch(() => []),
      ]);
      setRecordedBilletages(records);
      setAgenciesList(ags);
      setSystemUsersList(usrs);
      setCashSessions(sessions);

      const theoEntries = await Promise.all(
        sessions.slice(0, 30).map(async (s) => {
          const summary = await computeSessionTheoreticalBalance(s).catch(() => null);
          return [s.id, summary] as const;
        })
      );
      const nextTheo: Record<string, SessionTheoreticalSummary> = {};
      for (const [id, summary] of theoEntries) {
        if (summary) nextTheo[id] = summary;
      }
      setSessionTheoreticals(nextTheo);
    } catch (err) {
      console.warn('Erreur chargement historique billetages:', err);
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    void loadBilletageHistory();
  }, [user?.uid]);

  const handleOpenCashSession = async () => {
    if (!user) return;
    const selectedAgency = agenciesList.find((a) => a.id === openAgencyId);
    setSessionBusyId('open');
    setError(null);
    setMessage(null);
    try {
      const created = await openCashSession(
        {
          agencyId: openAgencyId || user.agencyId || 'agence-centrale',
          agencyName: selectedAgency?.name || openAgencyId || 'Agence',
          currency: openCurrency,
          openingBalance: Number(openBalanceInput.replace(',', '.')) || 0,
          notes: openNotes,
        },
        user
      );
      setMessage(`Session de caisse ${created.reference} ouverte en ${created.currency}.`);
      setOpenNotes('');
      await loadBilletageHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'ouvrir la session de caisse.");
    } finally {
      setSessionBusyId(null);
    }
  };

  const handleCloseCashSession = async (session: LocalCashSession) => {
    if (!user) return;
    setSessionBusyId(session.id);
    setError(null);
    setMessage(null);
    try {
      const counted = Number(countedClosingInput.replace(',', '.'));
      const updated = await closeCashSession(
        {
          sessionId: session.id,
          countedClosingBalance: counted,
          varianceJustification: varianceJustificationInput,
        },
        user
      );
      setMessage(
        updated.status === 'ecart_signale'
          ? `Session ${updated.reference} clôturée avec écart signalé (${updated.varianceAmount} ${updated.currency}).`
          : `Session ${updated.reference} clôturée sans écart, en attente de validation superviseur.`
      );
      setClosingSessionId(null);
      setCountedClosingInput('');
      setVarianceJustificationInput('');
      await loadBilletageHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la clôture de caisse.');
    } finally {
      setSessionBusyId(null);
    }
  };

  const handleValidateCashSession = async (session: LocalCashSession) => {
    if (!user) return;
    setSessionBusyId(session.id);
    setError(null);
    setMessage(null);
    try {
      const updated = await validateCashSession(session.id, 'Contrôle contradictoire validé', user);
      setMessage(`Session ${updated.reference} scellée et validée (4 yeux).`);
      await loadBilletageHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de valider cette session.');
    } finally {
      setSessionBusyId(null);
    }
  };

  const handleValidateBilletage = async (b: BilletageRecord) => {
    setValidatingId(b.id);
    try {
      const actor = user
        ? { uid: user.uid, name: user.displayName, role: user.role }
        : undefined;
      await validateBilletage(b.id, actor);
      setMessage(`Billetage ${b.reference || b.id} validé avec succès.`);
      await loadBilletageHistory();
      setTimeout(() => setMessage(null), 3500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur validation billetage.');
      setTimeout(() => setError(null), 3500);
    } finally {
      setValidatingId(null);
    }
  };

  const filteredBilletages = useMemo(() => {
    return recordedBilletages.filter((b) => {
      if (filterCurrency !== 'all' && b.currency !== filterCurrency) return false;
      if (filterAgency !== 'all' && b.agencyId !== filterAgency) return false;
      if (filterStatus !== 'all' && b.status !== filterStatus) return false;
      if (!historySearch.trim()) return true;
      const q = historySearch.toLowerCase();
      const agentName = systemUsersList.find((u) => u.uid === b.userId)?.displayName || '';
      const agencyName = agenciesList.find((a) => a.id === b.agencyId)?.name || '';
      return (
        (b.reference || '').toLowerCase().includes(q) ||
        b.id.toLowerCase().includes(q) ||
        agentName.toLowerCase().includes(q) ||
        agencyName.toLowerCase().includes(q)
      );
    });
  }, [recordedBilletages, filterCurrency, filterAgency, filterStatus, historySearch, systemUsersList, agenciesList]);

  const kpis = useMemo(() => {
    const businessRecords = recordedBilletages.filter(
      (b) => b.type === 'business' && b.status !== 'cancelled'
    );
    const latestPerUnit = new Map<string, BilletageRecord>();
    let validatedCount = 0;
    let pendingCount = 0;
    let discrepancyCount = 0;

    const sorted = [...businessRecords].sort((a, b) => b.createdAt - a.createdAt);
    for (const b of sorted) {
      const key = `${b.agencyId || 'central'}_${b.userId}_${b.currency}`;
      if (!latestPerUnit.has(key)) {
        latestPerUnit.set(key, b);
      }
      if (b.status === 'validated') validatedCount++;
      else pendingCount++;
      if (b.discrepancy && b.discrepancy !== 0) discrepancyCount++;
    }

    let totalUsd = 0;
    let totalCdf = 0;
    for (const latest of latestPerUnit.values()) {
      if (latest.currency === 'USD') totalUsd += latest.calculatedTotal;
      if (latest.currency === 'CDF') totalCdf += latest.calculatedTotal;
    }

    return { totalUsd, totalCdf, validatedCount, pendingCount, discrepancyCount };
  }, [recordedBilletages]);

  const activeRows = currency === 'USD' ? usdRows : cdfRows;

  const lines: BilletageLine[] = useMemo(() => {
    return activeRows.map((row) => ({
      denominationId: row.id,
      currency,
      denomination: row.value,
      quantity: row.quantity ?? 0,
      subtotal: row.value * (row.quantity ?? 0),
    }));
  }, [activeRows, currency]);

  const parsedExpectedAmount = useMemo(() => {
    if (!expectedAmount.trim()) {
      return null;
    }
    const normalized = expectedAmount.replace(',', '.');
    const value = Number(normalized);
    return Number.isFinite(value) && value >= 0 ? value : null;
  }, [expectedAmount]);

  const calculation = useMemo(() => {
    try {
      return calculateBilletage(currency, lines, null);
    } catch {
      const total = lines.reduce((sum, line) => sum + line.subtotal, 0);
      return {
        currency,
        total,
        declaredAmount: null,
        isCoherent: true,
      };
    }
  }, [currency, lines]);

  const totalCounted =
    Number(calculation.total) ||
    lines.reduce((sum, line) => sum + line.subtotal, 0);

  const gapStatus = useMemo(() => {
    if (parsedExpectedAmount === null) {
      return null;
    }
    const rawGap = totalCounted - parsedExpectedAmount;
    const gap =
      Math.abs(rawGap) < 0.005 ? 0 : Number(rawGap.toFixed(2));
    if (gap === 0) {
      return {
        status: 'EQUILIBRE' as GapStatusCode,
        label: 'ÉQUILIBRÉ',
        amount: 0,
      };
    }
    if (gap < 0) {
      return {
        status: 'MANQUANT' as GapStatusCode,
        label: `MANQUANT : ${formatMoney(Math.abs(gap), currency)}`,
        amount: Math.abs(gap),
      };
    }
    return {
      status: 'EXCEDENT' as GapStatusCode,
      label: `EXCÉDENT : ${formatMoney(gap, currency)}`,
      amount: gap,
    };
  }, [currency, parsedExpectedAmount, totalCounted]);

  const canAccessBilletage = Boolean(user);
  const canCreateBusinessBilletage =
    hasPermission('billetage.create') ||
    user?.role === 'administrateur_systeme' ||
    user?.role === 'directeur_general' ||
    user?.role === 'administrateur_agence' ||
    user?.role === 'agent';

  const updateRows = (
    updater: (rows: DenominationRow[]) => DenominationRow[]
  ) => {
    if (currency === 'USD') {
      setUsdRows(updater);
    } else {
      setCdfRows(updater);
    }
  };

  const updateQuantity = (rowId: string, rawValue: string) => {
    const cleaned = rawValue.replace(/[^\d]/g, '');
    const quantity =
      cleaned === '' ? null : Math.max(0, Number(cleaned));
    updateRows((rows) =>
      rows.map((row) =>
        row.id === rowId ? { ...row, quantity } : row
      )
    );
  };

  const stepQuantity = (rowId: string, delta: number) => {
    updateRows((rows) =>
      rows.map((row) => {
        if (row.id !== rowId) return row;
        const next = Math.max(0, (row.quantity ?? 0) + delta);
        return { ...row, quantity: next === 0 ? null : next };
      })
    );
  };

  const openAdjustment = (mode: AdjustmentMode, row: DenominationRow) => {
    if (!adjustmentEnabled) return;
    setError(null);
    setMessage(null);
    setAdjustment({
      mode,
      rowId: row.id,
      denomination: row.value,
      quantity: '',
    });
  };

  const applyAdjustment = () => {
    if (!adjustment) return;
    const amount = Number(adjustment.quantity);
    if (!Number.isFinite(amount) || amount <= 0 || !Number.isInteger(amount)) {
      setError('Veuillez saisir un nombre entier de billets supérieur à 0.');
      return;
    }
    const row = activeRows.find((item) => item.id === adjustment.rowId);
    if (!row) {
      setAdjustment(null);
      return;
    }
    const currentQuantity = row.quantity ?? 0;
    if (adjustment.mode === 'remove' && amount > currentQuantity) {
      setError(
        `Impossible : vous ne pouvez pas retirer ${amount} billets. Quantité disponible : ${currentQuantity}.`
      );
      return;
    }
    const newQuantity =
      adjustment.mode === 'add'
        ? currentQuantity + amount
        : currentQuantity - amount;

    updateQuantity(adjustment.rowId, String(newQuantity));
    setAdjustment(null);
    setError(null);
    setMessage(
      adjustment.mode === 'add'
        ? `${amount} billet(s) de ${formatMoney(adjustment.denomination, currency)} ajouté(s).`
        : `${amount} billet(s) de ${formatMoney(adjustment.denomination, currency)} retiré(s).`
    );
  };

  const resetBilletage = () => {
    if (currency === 'USD') {
      setUsdRows(createRows(USD_DENOMINATIONS));
    } else {
      setCdfRows(createRows(cdfDenominations));
    }
    setExpectedAmount('');
    setMessage(null);
    setError(null);
    setAdjustment(null);
  };

  const saveCdfConfiguration = () => {
    const values = cdfInput
      .split(',')
      .map((item) => Number(item.trim()))
      .filter((value) => Number.isFinite(value) && value > 0 && value !== 2000);
    const uniqueValues = Array.from(new Set(values)).sort((a, b) => b - a);
    if (uniqueValues.length === 0) {
      setError('Veuillez saisir au moins une coupure CDF valide.');
      return;
    }
    try {
      window.localStorage.setItem(CDF_STORAGE_KEY, JSON.stringify(uniqueValues));
    } catch {
      // ignore
    }
    setCdfDenominations(uniqueValues);
    setCdfRows(createRows(uniqueValues));
    setCdfInput('');
    setShowCdfSettings(false);
    setError(null);
    setMessage('Configuration des coupures CDF mise à jour.');
  };

  const toggleAdjustment = () => {
    const nextValue = !adjustmentEnabled;
    setAdjustmentEnabled(nextValue);
    try {
      window.localStorage.setItem(ADJUSTMENT_STORAGE_KEY, String(nextValue));
    } catch {
      // ignore
    }
    if (!nextValue) {
      setAdjustment(null);
    }
    setMessage(
      nextValue
        ? 'Les boutons d ajustement rapide sont activés.'
        : 'Les boutons d ajustement rapide sont désactivés.'
    );
  };

  const saveGapHistory = () => {
    if (parsedExpectedAmount === null || !gapStatus || !user) {
      return;
    }
    const rawGap = totalCounted - parsedExpectedAmount;
    const entry: GapHistoryEntry = {
      id: `gap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      montantAttendu: parsedExpectedAmount,
      montantCompte: totalCounted,
      ecart: Number(rawGap.toFixed(2)),
      statut: gapStatus.status,
      devise: currency,
      auteur: getAuthorLabel(user),
      date: new Date().toISOString(),
    };
    const nextHistory = [entry, ...gapHistory].slice(0, 100);
    setGapHistory(nextHistory);
    try {
      window.localStorage.setItem(GAP_HISTORY_STORAGE_KEY, JSON.stringify(nextHistory));
    } catch {
      // ignore
    }
  };

  const clearGapHistory = () => {
    setGapHistory([]);
    try {
      window.localStorage.removeItem(GAP_HISTORY_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  const saveBusinessBilletage = async () => {
    if (!user) {
      setError('Vous devez être connecté pour enregistrer un billetage professionnel.');
      return;
    }
    if (!canCreateBusinessBilletage) {
      setError('Vous ne disposez pas de la permission nécessaire pour enregistrer un billetage professionnel.');
      return;
    }
    if (parsedExpectedAmount === null) {
      setError('Veuillez saisir le montant attendu avant d enregistrer le billetage professionnel.');
      return;
    }

    setIsSaving(true);
    setError(null);
    setMessage(null);
    try {
      // Couche de vérification biométrique anti-usurpation
      await verifyBiometricIdentity({
        user,
        actionTitle: 'Validation Billetage de Caisse',
        actionDescription: `Certification officielle du comptage physique (${formatMoney(totalCounted, currency)})`,
      });

      await createBilletage({
        type: 'business',
        userId: user.uid,
        agencyId: user.agencyId || 'agence-centrale',
        currency,
        lines,
        declaredAmount: parsedExpectedAmount,
      });
      saveGapHistory();
      setMessage(
        gapStatus
          ? `Billetage professionnel certifié par empreinte et enregistré. Contrôle : ${gapStatus.label}.`
          : 'Billetage professionnel certifié et enregistré.'
      );
    } catch (saveError: any) {
      console.error('Erreur enregistrement billetage :', saveError);
      setError(saveError?.message || 'Impossible d enregistrer le billetage professionnel.');
    } finally {
      setIsSaving(false);
    }
  };

  const buildBilletageText = () => {
    const linesText = lines
      .filter((line) => line.quantity > 0)
      .map(
        (line) =>
          `${formatMoney(line.denomination, currency)} × ${line.quantity} = ${formatMoney(line.subtotal, currency)}`
      )
      .join('\n');
    const parts = [
      'Ets AMANI — Billetage',
      `Type : ${showBusiness ? 'Professionnel' : 'Personnel'}`,
      `Devise : ${currency}`,
      '',
      linesText || 'Aucune coupure saisie.',
      '',
      `Total compté : ${formatMoney(totalCounted, currency)}`,
    ];
    if (showBusiness && parsedExpectedAmount !== null) {
      parts.push(`Montant attendu : ${formatMoney(parsedExpectedAmount, currency)}`);
      if (gapStatus) {
        parts.push(`Contrôle : ${gapStatus.label}`);
      }
    }
    return parts.join('\n');
  };

  const shareBilletage = async () => {
    const text = buildBilletageText();
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: 'Billetage Ets AMANI', text });
        setMessage('Billetage partagé avec succès.');
        return;
      }
      await copyText(text);
      setMessage('Résumé du billetage copié dans le presse-papiers.');
    } catch {
      setError('Le partage n a pas pu être effectué.');
    }
  };

  const copyTotal = async () => {
    try {
      let text = `Total compté : ${formatMoney(totalCounted, currency)}`;
      if (showBusiness && parsedExpectedAmount !== null && gapStatus) {
        text += `\nMontant attendu : ${formatMoney(parsedExpectedAmount, currency)}`;
        text += `\n${gapStatus.label}`;
      }
      await copyText(text);
      setMessage('Résumé du total copié.');
    } catch {
      setError('Impossible de copier le total.');
    }
  };

  const exportAsPdf = async () => {
    setShowExportOptions(false);
    try {
      const resolvedAgencyName =
        agenciesList.find((a) => a.id === (openAgencyId || user?.agencyId))?.name ||
        user?.agencyId ||
        '';
      const { filename } = await exportBilletagePdf(
        {
          currency,
          type: showBusiness ? 'business' : 'personal',
          agencyName: resolvedAgencyName,
          lines: lines.map((l) => ({
            denomination: l.denomination,
            quantity: l.quantity,
            subtotal: l.subtotal,
          })),
          calculatedTotal: totalCounted,
          declaredAmount: showBusiness ? parsedExpectedAmount : null,
          discrepancy:
            showBusiness && parsedExpectedAmount !== null
              ? totalCounted - parsedExpectedAmount
              : null,
          createdAt: Date.now(),
        },
        { user, agencyLabel: resolvedAgencyName }
      );
      setMessage(`Fiche PDF téléchargée : ${filename}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la génération du PDF.');
    }
  };

  if (!canAccessBilletage) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800">
            <Calculator className="h-5 w-5 text-slate-600 dark:text-slate-300" />
          </div>
          <div>
            <h2 className="font-semibold text-slate-900 dark:text-white">Billetage</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">Connectez-vous pour utiliser le billetage.</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full overflow-hidden rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm">
      {/* Header */}
      <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-4 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <OfficialLogo size="md" />
            <div className="min-w-0">
              <h2 className="truncate text-lg font-bold text-slate-900 dark:text-white">
                Billetage & Caisse
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ets AMANI — Comptage et contrôle des liquidités USD / CDF
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            {user && (
              <div className="hidden sm:flex flex-nowrap items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs max-w-[220px]">
                <UserAvatar user={user} size="xs" className="shrink-0" />
                <div className="min-w-0">
                  <p
                    title={user.displayName}
                    className="truncate whitespace-nowrap font-bold text-slate-800 dark:text-slate-100"
                  >
                    {formatCompactUserName(user.displayName, 18)}
                  </p>
                  <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">Agent émetteur</p>
                </div>
              </div>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="flex h-11 w-11 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-300 transition hover:bg-slate-50 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white"
                aria-label="Fermer le billetage"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Switcher Mode: Calculateur direct vs Supervision & Historique */}
        <div className="mt-4 flex overflow-x-auto scrollbar-none border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveModuleMode('calculator')}
            className={`flex min-h-[42px] sm:min-h-0 items-center gap-2 whitespace-nowrap shrink-0 border-b-2 px-4 py-2.5 text-xs font-bold transition ${
              activeModuleMode === 'calculator'
                ? 'border-slate-900 dark:border-emerald-500 text-slate-950 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Calculator className="h-4 w-4" />
            Calculateur & Saisie Directe
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveModuleMode('supervision');
              void loadBilletageHistory();
            }}
            className={`flex min-h-[42px] sm:min-h-0 items-center gap-2 whitespace-nowrap shrink-0 border-b-2 px-4 py-2.5 text-xs font-bold transition ${
              activeModuleMode === 'supervision'
                ? 'border-slate-900 dark:border-emerald-500 text-slate-950 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <History className="h-4 w-4" />
            <span className="tabular-nums">Supervision & Historique des Billetages ({recordedBilletages.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveModuleMode('sessions');
              void loadBilletageHistory();
            }}
            className={`flex min-h-[42px] sm:min-h-0 items-center gap-2 whitespace-nowrap shrink-0 border-b-2 px-4 py-2.5 text-xs font-bold transition ${
              activeModuleMode === 'sessions'
                ? 'border-slate-900 dark:border-emerald-500 text-slate-950 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Lock className="h-4 w-4" />
            <span className="tabular-nums">Sessions de Caisse ({cashSessions.length})</span>
          </button>
        </div>

        {activeModuleMode === 'calculator' && (
          /* Tabs */
          <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => {
                setShowBusiness(false);
                setExpectedAmount('');
                setError(null);
                setMessage(null);
              }}
              className={`min-h-[42px] sm:min-h-0 rounded-md px-3 py-2 text-xs sm:text-sm font-semibold transition ${
                !showBusiness
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Billetage personnel
            </button>
            <button
              type="button"
              onClick={() => {
                setShowBusiness(true);
                setError(null);
                setMessage(null);
              }}
              className={`min-h-[42px] sm:min-h-0 rounded-md px-3 py-2 text-xs sm:text-sm font-semibold transition ${
                showBusiness
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Billetage professionnel
            </button>
          </div>
        )}
      </div>

      {activeModuleMode === 'calculator' && (
        <div className="pb-20 sm:pb-0">
          {/* Toolbar */}
      <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => {
                setCurrency('USD');
                setExpectedAmount('');
                setError(null);
                setMessage(null);
              }}
              className={`min-h-[38px] sm:min-h-0 rounded-md px-3.5 py-1.5 sm:px-3 sm:py-1 text-xs sm:text-sm font-semibold ${
                currency === 'USD'
                  ? 'bg-slate-900 dark:bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              USD
            </button>
            <button
              type="button"
              onClick={() => {
                setCurrency('CDF');
                setExpectedAmount('');
                setError(null);
                setMessage(null);
              }}
              className={`min-h-[38px] sm:min-h-0 rounded-md px-3.5 py-1.5 sm:px-3 sm:py-1 text-xs sm:text-sm font-semibold ${
                currency === 'CDF'
                  ? 'bg-slate-900 dark:bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              CDF
            </button>
          </div>
          <button
            type="button"
            onClick={resetBilletage}
            className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 sm:py-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Réinitialiser
          </button>
          <button
            type="button"
            onClick={copyTotal}
            className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 sm:py-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <Copy className="h-3.5 w-3.5" />
            Copier
          </button>
          <button
            type="button"
            onClick={shareBilletage}
            className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 sm:py-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <Share2 className="h-3.5 w-3.5" />
            Partager
          </button>
          <button
            type="button"
            onClick={() => void exportAsPdf()}
            className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 px-3 py-2 sm:py-1.5 text-xs sm:text-sm font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500"
          >
            <Download className="h-3.5 w-3.5" />
            Exporter PDF
          </button>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowAdjustmentSettings((v) => !v)}
              className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 sm:py-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Saisie lot
            </button>
            {showBusiness && (
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 sm:py-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <History className="h-3.5 w-3.5" />
                Historique
              </button>
            )}
          </div>
        </div>

        {showAdjustmentSettings && (
          <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  Saisie rapide par lot (+Lot)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Les boutons + et - incrémentent d&apos;un billet à une main ; activez +Lot pour ajouter ou retirer plusieurs billets d&apos;un coup.
                </p>
              </div>
              <button
                type="button"
                onClick={toggleAdjustment}
                className={`inline-flex min-h-[40px] sm:min-h-0 items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  adjustmentEnabled
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-600'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    adjustmentEnabled ? 'bg-white' : 'bg-slate-500 dark:bg-slate-400'
                  }`}
                />
                {adjustmentEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Business Setup */}
      {showBusiness && (
        <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-4 sm:px-5">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div>
              <label
                htmlFor="expected-amount"
                className="mb-1.5 block text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                Montant attendu en caisse
              </label>
              <input
                id="expected-amount"
                type="number"
                min="0"
                step={currency === 'USD' ? '0.01' : '1'}
                inputMode="decimal"
                value={expectedAmount}
                onChange={(event) => {
                  setExpectedAmount(event.target.value);
                  setError(null);
                }}
                placeholder={currency === 'USD' ? 'Ex. 1250' : 'Ex. 250000'}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-base font-semibold tabular-nums text-slate-900 dark:text-white outline-none transition focus:border-slate-500 dark:focus:border-slate-400 focus:ring-2 focus:ring-slate-200 dark:focus:ring-slate-700"
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => {
                  setCdfInput(cdfDenominations.join(', '));
                  setShowCdfSettings((v) => !v);
                }}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                <Settings2 className="h-4 w-4" />
                Coupures CDF
              </button>
            </div>
          </div>

          {showCdfSettings && (
            <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3">
              <label
                htmlFor="cdf-denominations"
                className="mb-1.5 block text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                Coupures CDF disponibles (séparées par des virgules)
              </label>
              <input
                id="cdf-denominations"
                type="text"
                value={cdfInput}
                onChange={(e) => setCdfInput(e.target.value)}
                placeholder="20000, 10000, 5000, 1000, 500, 200, 100, 50"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs sm:text-sm text-slate-900 dark:text-white tabular-nums outline-none"
              />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                La coupure 2 000 CDF est automatiquement exclue.
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={saveCdfConfiguration}
                  className="rounded-lg bg-slate-900 dark:bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-emerald-500"
                >
                  Appliquer
                </button>
                <button
                  type="button"
                  onClick={() => setShowCdfSettings(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  Annuler
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Messages */}
      {(message || error) && (
        <div className="px-4 pt-4 sm:px-5">
          {message && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2.5 text-xs sm:text-sm text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{message}</span>
            </div>
          )}
          {error && (
            <div className="mt-2 flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2.5 text-xs sm:text-sm text-red-800 dark:text-red-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>
      )}

      {/* Gap status */}
      {showBusiness && gapStatus && (
        <div className="px-4 pt-4 sm:px-5">
          <div
            className={`rounded-xl border px-4 py-3 ${
              gapStatus.status === 'EQUILIBRE'
                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                : gapStatus.status === 'MANQUANT'
                ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300'
                : 'border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-bold tabular-nums">{gapStatus.label}</p>
                <p className="text-xs mt-0.5 opacity-90 tabular-nums">
                  Compté : {formatMoney(totalCounted, currency)} | Attendu : {formatMoney(parsedExpectedAmount ?? 0, currency)}
                </p>
              </div>
              <button
                type="button"
                onClick={saveGapHistory}
                className="min-h-[40px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 sm:py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Historiser
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Denominations table */}
      <div className="px-3 py-4 sm:px-5">
        <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 bg-slate-50 dark:bg-slate-950/50 px-3 py-2.5 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 sm:grid-cols-[minmax(0,1fr)_170px_130px] sm:px-4">
            <span>Coupure</span>
            <span className="text-center">Quantité</span>
            <span className="text-right">Sous-total</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {activeRows.map((row) => {
              const qty = row.quantity ?? 0;
              const subtotal = row.value * qty;
              return (
                <div
                  key={row.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_170px_130px] sm:px-4"
                >
                  <div className="min-w-0">
                    <p className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white sm:text-base">
                      {formatMoney(row.value, currency)}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">coupure</span>
                      {adjustmentEnabled && (
                        <button
                          type="button"
                          onClick={() => openAdjustment('add', row)}
                          className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300"
                          title="Ajouter ou retirer un lot de billets"
                        >
                          +Lot
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-center">
                    <button
                      type="button"
                      aria-label={`Retirer un billet de ${formatMoney(row.value, currency)}`}
                      disabled={qty <= 0}
                      onClick={() => stepQuantity(row.id, -1)}
                      className="flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-l-xl sm:rounded-l-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 active:scale-95 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-35 disabled:pointer-events-none transition"
                    >
                      <Minus className="h-4 w-4 sm:h-4 sm:w-4" />
                    </button>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      aria-label={`Quantité de coupures ${formatMoney(row.value, currency)}`}
                      value={row.quantity ?? ''}
                      onChange={(event) => updateQuantity(row.id, event.target.value)}
                      className="h-11 w-12 sm:h-9 sm:w-14 border-y border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-1 text-center font-mono text-sm sm:text-sm font-bold tabular-nums text-slate-900 dark:text-white outline-none focus:bg-slate-50 dark:focus:bg-slate-900"
                    />
                    <button
                      type="button"
                      aria-label={`Ajouter un billet de ${formatMoney(row.value, currency)}`}
                      onClick={() => stepQuantity(row.id, 1)}
                      className="flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-r-xl sm:rounded-r-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 active:scale-95 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:text-emerald-600 dark:hover:text-emerald-400 transition"
                    >
                      <Plus className="h-4 w-4 sm:h-4 sm:w-4" />
                    </button>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white sm:text-base">
                      {formatMoney(subtotal, currency)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Summary footer */}
      <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {showBusiness ? 'Total compté en caisse' : 'Total calculé'}
            </p>
            <p className="mt-1 font-mono text-2xl font-black tabular-nums text-slate-900 dark:text-white sm:text-3xl">
              {formatMoney(totalCounted, currency)}
            </p>
          </div>
          {showBusiness && (
            <button
              type="button"
              onClick={async () => {
                await saveBusinessBilletage();
                void loadBilletageHistory();
              }}
              disabled={isSaving}
              className="inline-flex min-h-[44px] sm:min-h-0 items-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-600 px-4 py-2.5 text-xs sm:text-sm font-bold text-white transition hover:bg-slate-800 dark:hover:bg-emerald-500 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {isSaving ? 'Enregistrement...' : 'Enregistrer le billetage'}
            </button>
          )}
        </div>
      </div>

      {/* Barre flottante ancrée en bas d'écran sur mobile pour comptage à une main */}
      <div
        role="region"
        aria-label="Total compté en direct"
        className="sm:hidden fixed inset-x-3 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-30 rounded-xl border border-slate-200/95 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3.5 py-2 shadow-xl backdrop-blur-md print:hidden"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Total ({currency})
              </span>
              {showBusiness && gapStatus && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tabular-nums ${
                    gapStatus.status === 'EQUILIBRE'
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                      : gapStatus.status === 'MANQUANT'
                        ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                  }`}
                >
                  {gapStatus.status === 'EQUILIBRE'
                    ? 'Équilibré'
                    : gapStatus.status === 'MANQUANT'
                      ? `-${formatMoney(gapStatus.amount, currency)}`
                      : `+${formatMoney(gapStatus.amount, currency)}`}
                </span>
              )}
            </div>
            <p className="truncate text-lg font-black tabular-nums text-slate-900 dark:text-white leading-tight">
              {formatMoney(totalCounted, currency)}
            </p>
          </div>
          {showBusiness ? (
            <button
              type="button"
              onClick={async () => {
                await saveBusinessBilletage();
                void loadBilletageHistory();
              }}
              disabled={isSaving}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-emerald-600 px-3.5 text-xs font-bold text-white transition active:scale-95 disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{isSaving ? 'En cours...' : 'Enregistrer'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={copyTotal}
              className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-xs font-bold text-slate-800 dark:text-slate-100 transition active:scale-95 whitespace-nowrap"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>Copier</span>
            </button>
          )}
        </div>
      </div>
      </div>
      )}

      {/* SUPERVISION & HISTORIQUE DES BILLETAGES */}
      {activeModuleMode === 'supervision' && (
        <div className="p-4 sm:p-5 space-y-5">
          {/* Messages */}
          {(message || error) && (
            <div>
              {message && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{message}</span>
                </div>
              )}
              {error && (
                <div className="mt-2 flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2.5 text-xs text-red-800 dark:text-red-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </div>
          )}

          {/* Synthèse des liquidités réelles */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Total USD en Caisse
              </span>
              <p className="mt-1 font-mono text-lg sm:text-xl font-black tabular-nums text-slate-900 dark:text-white">
                ${kpis.totalUsd.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Total CDF en Caisse
              </span>
              <p className="mt-1 font-mono text-lg sm:text-xl font-black tabular-nums text-slate-900 dark:text-white">
                {kpis.totalCdf.toLocaleString('fr-FR')} CDF
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Billetages Validés
              </span>
              <p className="mt-1 text-lg sm:text-xl font-black tabular-nums text-emerald-700 dark:text-emerald-400">
                {kpis.validatedCount}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                En Attente / Écarts
              </span>
              <p className="mt-1 text-lg sm:text-xl font-black tabular-nums text-amber-700 dark:text-amber-400">
                {kpis.pendingCount} <span className="text-xs font-normal text-slate-500 dark:text-slate-400">({kpis.discrepancyCount} écarts)</span>
              </p>
            </div>
          </div>

          {/* Filtres & Recherche */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Rechercher par référence, caissier ou agence..."
                className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 py-2 pl-9 pr-4 text-xs text-slate-900 dark:text-white outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-slate-400 dark:focus:border-slate-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={filterCurrency}
                onChange={(e) => setFilterCurrency(e.target.value as 'all' | 'USD' | 'CDF')}
                className="min-h-[42px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-semibold text-slate-700 dark:text-slate-200 outline-none"
              >
                <option value="all">Toutes devises</option>
                <option value="USD">USD ($)</option>
                <option value="CDF">CDF (FC)</option>
              </select>

              <select
                value={filterAgency}
                onChange={(e) => setFilterAgency(e.target.value)}
                className="min-h-[42px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-semibold text-slate-700 dark:text-slate-200 outline-none"
              >
                <option value="all">Toutes les agences</option>
                {agenciesList.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>

              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="min-h-[42px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-semibold text-slate-700 dark:text-slate-200 outline-none"
              >
                <option value="all">Tous les statuts</option>
                <option value="validated">Validés</option>
                <option value="draft">Brouillons</option>
                <option value="completed">Finalisés</option>
              </select>

              <button
                type="button"
                onClick={loadBilletageHistory}
                disabled={loadingHistory}
                className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
                Actualiser
              </button>
            </div>
          </div>

          {/* Cartes empilées responsive sur mobile */}
          <div className="md:hidden space-y-2.5">
            {filteredBilletages.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucun billetage enregistré dans le système correspondant aux filtres.
              </div>
            ) : (
              filteredBilletages.map((b) => {
                const agent = systemUsersList.find((u) => u.uid === b.userId);
                const agency = agenciesList.find((a) => a.id === b.agencyId);
                const hasDiscrepancy = b.discrepancy !== null && b.discrepancy !== undefined && b.discrepancy !== 0;

                return (
                  <div
                    key={b.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white truncate">
                          {b.reference || b.id.slice(0, 12)}
                        </p>
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                          {new Date(b.createdAt).toLocaleString('fr-FR')}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                          b.status === 'validated'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : b.status === 'completed'
                            ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                            : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {b.status === 'validated' ? 'Validé' : b.status === 'completed' ? 'Finalisé' : 'Brouillon'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-100 dark:border-slate-800 py-2">
                      <div className="flex flex-nowrap items-center gap-1.5 min-w-0">
                        <UserAvatar
                          uid={b.userId}
                          name={agent?.displayName || 'Caissier'}
                          photoURL={agent?.photoURL}
                          size="xs"
                          className="shrink-0"
                        />
                        <div className="min-w-0">
                          <p
                            title={agent?.displayName || b.userId}
                            className="font-semibold text-slate-800 dark:text-slate-100 truncate whitespace-nowrap"
                          >
                            {formatCompactUserName(agent?.displayName || b.userId, 18, 'Caissier')}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {agency?.name || 'Siège / Non spécifiée'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`rounded px-1.5 py-0.5 font-bold ${
                            b.currency === 'USD'
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                              : 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                          }`}
                        >
                          {b.currency}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {b.type === 'business' ? 'Pro' : 'Perso'}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Total Compté</span>
                        <span className="font-black tabular-nums text-slate-900 dark:text-white">
                          {formatMoney(b.calculatedTotal, b.currency)}
                        </span>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Attendu / Écart</span>
                        {b.declaredAmount !== null && b.declaredAmount !== undefined ? (
                          <div className="tabular-nums">
                            <span className="font-bold text-slate-700 dark:text-slate-200">
                              {formatMoney(b.declaredAmount, b.currency)}
                            </span>
                            {hasDiscrepancy ? (
                              <span className={`block text-[10px] font-bold ${b.discrepancy! > 0 ? 'text-blue-700 dark:text-blue-400' : 'text-red-600 dark:text-red-400'}`}>
                                {b.discrepancy! > 0 ? `+${formatMoney(b.discrepancy!, b.currency)}` : formatMoney(b.discrepancy!, b.currency)}
                              </span>
                            ) : (
                              <span className="block text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">Équilibré</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setDetailBilletage(b)}
                        className="flex-1 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Coupures
                      </button>
                      {b.status !== 'validated' && (
                        <button
                          type="button"
                          disabled={validatingId === b.id}
                          onClick={() => void handleValidateBilletage(b)}
                          className="flex-1 inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3 py-2 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-95 disabled:opacity-50"
                        >
                          {validatingId === b.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                          Valider
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Table des Billetages (Bureau) */}
          <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="p-3.5">Date & Réf</th>
                  <th className="p-3.5">Agence & Caissier</th>
                  <th className="p-3.5">Type & Devise</th>
                  <th className="p-3.5 text-right">Total Compté</th>
                  <th className="p-3.5 text-right">Attendu / Écart</th>
                  <th className="p-3.5 text-center">Statut</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                {filteredBilletages.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-500 dark:text-slate-400">
                      Aucun billetage enregistré dans le système correspondant aux filtres.
                    </td>
                  </tr>
                ) : (
                  filteredBilletages.map((b) => {
                    const agent = systemUsersList.find((u) => u.uid === b.userId);
                    const agency = agenciesList.find((a) => a.id === b.agencyId);
                    const hasDiscrepancy = b.discrepancy !== null && b.discrepancy !== undefined && b.discrepancy !== 0;

                    return (
                      <tr key={b.id} className="transition hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="p-3.5">
                          <p className="font-bold text-slate-900 dark:text-white">{b.reference || b.id.slice(0, 12)}</p>
                          <p className="text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                            {new Date(b.createdAt).toLocaleString()}
                          </p>
                        </td>
                        <td className="p-3.5">
                          <p className="font-bold text-slate-800 dark:text-slate-100">{agency?.name || 'Siège / Non spécifiée'}</p>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            <ActorBadge
                              uid={b.userId}
                              name={agent?.displayName || b.userId}
                              photoURL={agent?.photoURL}
                              size="xs"
                              maxNameLength={20}
                              fallbackLabel="Caissier"
                            />
                          </div>
                        </td>
                        <td className="p-3.5">
                          <span
                            className={`rounded px-1.5 py-0.5 font-bold ${
                              b.currency === 'USD'
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                : 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                            }`}
                          >
                            {b.currency}
                          </span>
                          <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {b.type === 'business' ? 'Professionnel' : 'Personnel'}
                          </span>
                        </td>
                        <td className="p-3.5 text-right font-black tabular-nums text-slate-900 dark:text-white">
                          {formatMoney(b.calculatedTotal, b.currency)}
                        </td>
                        <td className="p-3.5 text-right tabular-nums">
                          {b.declaredAmount !== null && b.declaredAmount !== undefined ? (
                            <div>
                              <p className="font-bold text-slate-700 dark:text-slate-200">{formatMoney(b.declaredAmount, b.currency)}</p>
                              {hasDiscrepancy ? (
                                <span className={`inline-block text-[10px] font-bold ${b.discrepancy! > 0 ? 'text-blue-700 dark:text-blue-400' : 'text-red-600 dark:text-red-400'}`}>
                                  {b.discrepancy! > 0 ? `+${formatMoney(b.discrepancy!, b.currency)}` : formatMoney(b.discrepancy!, b.currency)}
                                </span>
                              ) : (
                                <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">Équilibré</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">—</span>
                          )}
                        </td>
                        <td className="p-3.5 text-center">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                              b.status === 'validated'
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                : b.status === 'completed'
                                ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {b.status === 'validated' ? 'Validé' : b.status === 'completed' ? 'Finalisé' : 'Brouillon'}
                          </span>
                        </td>
                        <td className="p-3.5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailBilletage(b)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                            >
                              <Eye className="h-3 w-3" />
                              Coupures
                            </button>
                            {b.status !== 'validated' && (
                              <button
                                type="button"
                                disabled={validatingId === b.id}
                                onClick={() => void handleValidateBilletage(b)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-2.5 py-1 text-[11px] font-bold text-white dark:text-[#0B192C] hover:opacity-95 disabled:opacity-50 whitespace-nowrap"
                              >
                                {validatingId === b.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="h-3 w-3" />
                                )}
                                Valider
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Section Écarts consignés en séance */}
          {gapHistory.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100 tabular-nums">
                  Écarts consignés en séance locale ({gapHistory.length})
                </h3>
                <button
                  type="button"
                  onClick={clearGapHistory}
                  className="text-[11px] font-semibold text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-300"
                >
                  Effacer l'historique local
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                {gapHistory.map((entry) => (
                  <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">
                        {entry.statut === 'EQUILIBRE' ? 'Équilibré' : entry.statut === 'MANQUANT' ? 'Manquant en caisse' : 'Excédent en caisse'}
                      </p>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                        {new Date(entry.date).toLocaleString()} • Attendu : {formatMoney(entry.montantAttendu, entry.devise)} • Compté : {formatMoney(entry.montantCompte, entry.devise)} • {entry.auteur}
                      </p>
                    </div>
                    <span className="font-mono font-bold tabular-nums text-slate-700 dark:text-slate-200">
                      Écart : {formatMoney(entry.ecart, entry.devise)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SESSIONS DE CAISSE JOURNALIÈRES (OUVERTURE, THÉORIQUE, CLÔTURE & VALIDATION 4 YEUX) */}
      {activeModuleMode === 'sessions' && (
        <div className="p-4 sm:p-5 space-y-5">
          {(message || error) && (
            <div>
              {message && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{message}</span>
                </div>
              )}
              {error && (
                <div className="mt-2 flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2.5 text-xs text-red-800 dark:text-red-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </div>
          )}

          {/* Ouverture d'une session de caisse */}
          {canCreateBusinessBilletage && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Unlock className="h-3.5 w-3.5 text-emerald-600" />
                    Ouvrir une session de caisse journalière
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Un guichetier ne peut tenir qu&apos;une seule session ouverte par agence et par devise.
                  </p>
                </div>
                {totalCounted > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenCurrency(currency);
                      setOpenBalanceInput(String(totalCounted));
                    }}
                    className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 text-[11px] font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100"
                  >
                    Utiliser comptage calculateur ({formatMoney(totalCounted, currency)} {currency})
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Agence
                  </label>
                  <select
                    value={openAgencyId}
                    disabled={
                      user?.role !== 'directeur_general' &&
                      user?.role !== 'administrateur_systeme'
                    }
                    onChange={(e) => setOpenAgencyId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-70"
                  >
                    {agenciesList.length > 0 ? (
                      agenciesList.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))
                    ) : (
                      <option value={openAgencyId}>{openAgencyId}</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Devise
                  </label>
                  <select
                    value={openCurrency}
                    onChange={(e) => setOpenCurrency(e.target.value as 'USD' | 'CDF')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-semibold text-slate-800 dark:text-slate-100"
                  >
                    <option value="USD">USD ($)</option>
                    <option value="CDF">CDF (FC)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Fond d&apos;ouverture
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={openBalanceInput}
                    onChange={(e) => setOpenBalanceInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono font-bold text-slate-900 dark:text-white"
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={sessionBusyId === 'open'}
                    onClick={() => void handleOpenCashSession()}
                    className="w-full min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3 py-2 font-bold text-white dark:text-[#0B192C] hover:opacity-95 disabled:opacity-50"
                  >
                    {sessionBusyId === 'open' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    Ouvrir la caisse
                  </button>
                </div>
              </div>

              <input
                type="text"
                value={openNotes}
                onChange={(e) => setOpenNotes(e.target.value)}
                placeholder="Observations d'ouverture (optionnel)..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-800 dark:text-slate-100"
              />
            </div>
          )}

          {/* Liste des sessions de caisse */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Suivi des sessions & rapprochement journalier ({cashSessions.length})
              </h3>
              <button
                type="button"
                onClick={() => void loadBilletageHistory()}
                disabled={loadingHistory}
                className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
                Actualiser
              </button>
            </div>

            {cashSessions.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucune session de caisse ouverte ou clôturée pour ce périmètre.
              </div>
            ) : (
              <div className="space-y-3">
                {cashSessions.map((s) => {
                  const theo = sessionTheoreticals[s.id];
                  const expectedNow = theo ? theo.expectedClosingBalance : s.expectedClosingBalance;
                  const sessionEval = evaluateCashSessionControlState(s, user);
                  const canValidateRole =
                    user?.role === 'directeur_general' ||
                    user?.role === 'administrateur_systeme' ||
                    user?.role === 'administrateur_agence' ||
                    hasPermission('op.supervise_validate');
                  const canSupervisorValidate =
                    (s.status === 'fermee_en_attente' || s.status === 'ecart_signale') &&
                    !sessionEval.fourEyesBlocked &&
                    canValidateRole;

                  return (
                    <div
                      key={s.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-black text-slate-900 dark:text-white">
                              {s.reference}
                            </span>
                            <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 dark:text-slate-200">
                              {s.currency}
                            </span>
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase border ${
                                CONTROL_SEVERITY_STYLES[sessionEval.severity].badge
                              }`}
                            >
                              {s.status === 'validee'
                                ? 'Validée & Scellée'
                                : s.status === 'ecart_signale'
                                  ? 'Écart signalé'
                                  : s.status === 'fermee_en_attente'
                                    ? 'Attente validation 4 yeux'
                                    : 'Ouverte'}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <ActorBadge
                              uid={s.cashierUid}
                              name={s.cashierName}
                              prefixLabel="Caissier :"
                              size="xxs"
                              maxNameLength={18}
                              className="text-slate-700 dark:text-slate-200"
                            />
                            <span>• Agence : <strong>{s.agencyName}</strong></span>
                            <span>• Ouverte le {new Date(s.openedAt).toLocaleString('fr-FR')}</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {s.status === 'ouverte' && (
                            <button
                              type="button"
                              onClick={() => {
                                setClosingSessionId(closingSessionId === s.id ? null : s.id);
                                setCountedClosingInput(
                                  totalCounted > 0 && currency === s.currency
                                    ? String(totalCounted)
                                    : String(expectedNow)
                                );
                                setVarianceJustificationInput('');
                              }}
                              className="min-h-[42px] sm:min-h-0 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3.5 py-2 sm:px-3 sm:py-1.5 text-xs font-bold text-white dark:text-[#0B192C]"
                            >
                              Clôturer la session
                            </button>
                          )}
                          {(s.status === 'fermee_en_attente' || s.status === 'ecart_signale') &&
                            canValidateRole && (
                              <button
                                type="button"
                                disabled={sessionBusyId === s.id || sessionEval.fourEyesBlocked}
                                title={sessionEval.fourEyesReason || undefined}
                                onClick={() => void handleValidateCashSession(s)}
                                className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3.5 py-2 sm:px-3 sm:py-1.5 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-95 disabled:opacity-45 disabled:cursor-not-allowed"
                              >
                                {sessionBusyId === s.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                )}
                                {canSupervisorValidate
                                  ? 'Valider & Sceller (4 yeux)'
                                  : 'Validation 4 yeux (tiers requis)'}
                              </button>
                            )}
                        </div>
                      </div>

                      <CashSessionStepper session={s} currentUser={user} />

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                          <span className="text-[10px] uppercase text-slate-400 font-bold">Ouverture</span>
                          <p className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                            {formatMoney(s.openingBalance, s.currency as BilletageCurrency)} {s.currency}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                          <span className="text-[10px] uppercase text-slate-400 font-bold">Entrées / Sorties</span>
                          <p className="font-mono font-bold tabular-nums text-slate-800 dark:text-slate-200">
                            +{formatMoney(theo?.cashInflows ?? 0, s.currency as BilletageCurrency)} / -{formatMoney(theo?.cashOutflows ?? 0, s.currency as BilletageCurrency)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                          <span className="text-[10px] uppercase text-slate-400 font-bold">Théorique Attendu</span>
                          <p className="font-mono font-black tabular-nums text-blue-700 dark:text-blue-400">
                            {formatMoney(expectedNow, s.currency as BilletageCurrency)} {s.currency}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                          <span className="text-[10px] uppercase text-slate-400 font-bold">Compté Clôture</span>
                          <p className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                            {s.countedClosingBalance !== null && s.countedClosingBalance !== undefined
                              ? `${formatMoney(s.countedClosingBalance, s.currency as BilletageCurrency)} ${s.currency}`
                              : '—'}
                          </p>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5">
                          <span className="text-[10px] uppercase text-slate-400 font-bold">Écart</span>
                          <p
                            className={`font-mono font-black tabular-nums ${
                              s.varianceAmount === null || s.varianceAmount === undefined
                                ? 'text-slate-400'
                                : Math.abs(s.varianceAmount) < 0.01
                                  ? 'text-emerald-600'
                                  : 'text-red-600'
                            }`}
                          >
                            {s.varianceAmount !== null && s.varianceAmount !== undefined
                              ? `${formatMoney(s.varianceAmount, s.currency as BilletageCurrency)} ${s.currency}`
                              : '—'}
                          </p>
                        </div>
                      </div>

                      {s.varianceJustification && (
                        <p className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
                          <strong>Justification écart :</strong> {s.varianceJustification}
                        </p>
                      )}

                      {s.validatedByName && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                          <ActorBadge
                            uid={s.validatedByUid}
                            name={s.validatedByName}
                            prefixLabel="Scellée par"
                            size="xxs"
                            maxNameLength={18}
                            className="text-emerald-800 dark:text-emerald-300"
                          />
                          <span className="tabular-nums">
                            le {s.validatedAt ? new Date(s.validatedAt).toLocaleString('fr-FR') : '—'}
                          </span>
                        </div>
                      )}

                      {closingSessionId === s.id && s.status === 'ouverte' && (
                        <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-3 space-y-2.5 text-xs">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label className="block font-semibold text-slate-700 dark:text-slate-200 mb-1">
                                Montant physique compté ({s.currency})
                              </label>
                              <div className="flex gap-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={countedClosingInput}
                                  onChange={(e) => setCountedClosingInput(e.target.value)}
                                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono font-bold"
                                />
                                {currency === s.currency && totalCounted > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setCountedClosingInput(String(totalCounted))}
                                    className="rounded-lg border border-slate-300 dark:border-slate-600 px-2.5 py-1 text-[11px] font-bold whitespace-nowrap"
                                  >
                                    Calculateur
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="sm:col-span-2">
                              <SelectWithOther
                                label="Justification d'écart (obligatoire si écart ≠ 0)"
                                value={varianceJustificationInput}
                                onChange={setVarianceJustificationInput}
                                options={[
                                  { value: 'Aucun écart constaté', label: 'Aucun écart constaté' },
                                  {
                                    value: 'Erreur de rendu monnaie à régulariser',
                                    label: 'Erreur de rendu monnaie à régulariser',
                                  },
                                  {
                                    value: 'Billet détérioré mis en réserve',
                                    label: 'Billet détérioré mis en réserve',
                                  },
                                  {
                                    value: 'Opération terrain en attente de synchronisation',
                                    label: 'Opération terrain en attente de synchronisation',
                                  },
                                ]}
                                emptyOptionLabel="-- Sélectionner ou préciser ci-contre --"
                                mode="free"
                                otherButtonLabel="Autre (+)"
                                otherPlaceholder="Expliquez librement la cause exacte de l'écart constaté..."
                                helperText="Choisissez un motif courant ou cliquez sur Autre (+) pour saisir votre propre justification."
                              />
                            </div>
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setClosingSessionId(null)}
                              className="rounded-lg border border-slate-300 dark:border-slate-600 px-3 py-1.5 font-semibold"
                            >
                              Annuler
                            </button>
                            <button
                              type="button"
                              disabled={sessionBusyId === s.id}
                              onClick={() => void handleCloseCashSession(s)}
                              className="min-h-[42px] sm:min-h-0 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3.5 py-1.5 font-bold text-white dark:text-[#0B192C]"
                            >
                              Confirmer la clôture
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
      )}

      {/* Modal Détails des coupures d'un billetage */}
      {detailBilletage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-3 min-w-0">
                <OfficialLogo size="md" />
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                    Fiche Officielle de Billetage ({detailBilletage.currency})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                    Réf : {detailBilletage.reference || detailBilletage.id} • {new Date(detailBilletage.createdAt).toLocaleString('fr-FR')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailBilletage(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 max-h-[60vh] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 font-bold uppercase text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="p-2.5">Coupure</th>
                    <th className="p-2.5 text-center">Quantité</th>
                    <th className="p-2.5 text-right">Sous-total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {detailBilletage.lines.map((line) => (
                    <tr key={line.denominationId}>
                      <td className="p-2.5 font-bold tabular-nums text-slate-800 dark:text-slate-200">
                        {formatMoney(line.denomination, detailBilletage.currency)}
                      </td>
                      <td className="p-2.5 text-center font-mono font-bold tabular-nums text-slate-700 dark:text-slate-300">
                        {line.quantity}
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatMoney(line.subtotal, detailBilletage.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800 pt-3">
              <div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Total calculé :</span>
                <p className="text-lg font-black tabular-nums text-slate-900 dark:text-white">
                  {formatMoney(detailBilletage.calculatedTotal, detailBilletage.currency)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const agencyLabel =
                        agenciesList.find((a) => a.id === detailBilletage.agencyId)?.name ||
                        detailBilletage.agencyId ||
                        '';
                      const { filename } = await exportBilletagePdf(
                        {
                          id: detailBilletage.id,
                          reference: detailBilletage.reference,
                          currency: detailBilletage.currency,
                          type: detailBilletage.type,
                          status: detailBilletage.status,
                          agencyName: agencyLabel,
                          lines: detailBilletage.lines.map((l) => ({
                            denomination: l.denomination,
                            quantity: l.quantity,
                            subtotal: l.subtotal,
                          })),
                          calculatedTotal: detailBilletage.calculatedTotal,
                          declaredAmount: detailBilletage.declaredAmount,
                          discrepancy: detailBilletage.discrepancy,
                          createdAt: detailBilletage.createdAt,
                        },
                        { user, agencyLabel }
                      );
                      setMessage(`Fiche PDF téléchargée : ${filename}`);
                    } catch (err) {
                      setError(
                        err instanceof Error ? err.message : 'Erreur lors de la génération du PDF.'
                      );
                    }
                  }}
                  className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition"
                >
                  <Download className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Télécharger PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition"
                >
                  <FileText className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <span>Imprimer</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDetailBilletage(null)}
                  className="min-h-[42px] sm:min-h-0 rounded-lg bg-slate-900 dark:bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 dark:hover:bg-emerald-500"
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Adjustment modal */}
      {adjustment && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-slate-900 dark:text-white">
                  {adjustment.mode === 'add' ? 'Ajouter un lot de billets' : 'Retirer un lot de billets'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Coupure : <strong className="text-slate-800 dark:text-slate-200">{formatMoney(adjustment.denomination, currency)}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustment(null)}
                className="flex h-10 w-10 sm:h-8 sm:w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4">
              <div className="grid grid-cols-2 gap-2 mb-3">
                <button
                  type="button"
                  onClick={() => setAdjustment({ ...adjustment, mode: 'add' })}
                  className={`min-h-[40px] rounded-lg text-xs font-bold border transition ${
                    adjustment.mode === 'add'
                      ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  + Ajouter
                </button>
                <button
                  type="button"
                  onClick={() => setAdjustment({ ...adjustment, mode: 'remove' })}
                  className={`min-h-[40px] rounded-lg text-xs font-bold border transition ${
                    adjustment.mode === 'remove'
                      ? 'border-red-500 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  - Retirer
                </button>
              </div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Quantité de billets
              </label>
              <input
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                autoFocus
                value={adjustment.quantity}
                onChange={(e) =>
                  setAdjustment({
                    ...adjustment,
                    quantity: e.target.value.replace(/[^\d]/g, ''),
                  })
                }
                placeholder="Ex. 5"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 text-center text-xl font-bold tabular-nums text-slate-900 dark:text-white outline-none"
              />
            </div>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAdjustment(null)}
                className="min-h-[44px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={applyAdjustment}
                className={`min-h-[44px] sm:min-h-0 rounded-lg p-2.5 text-xs sm:text-sm font-bold text-white ${
                  adjustment.mode === 'add' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {adjustment.mode === 'add' ? 'Ajouter' : 'Retirer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
