import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Banknote,
  Check,
  ClipboardCheck,
  Eye,
  FileText,
  History,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import ActorBadge from '../../../components/common/ActorBadge';
import UserAvatar from '../../../components/common/UserAvatar';
import { OperationWorkflowStepper } from '../../../components/common/InternalControlStepper';
import { useAuth } from '../../../contexts/AuthContext';
import { db, type LocalSmsOperation } from '../../../lib/db';
import { getAgencies, type Agency } from '../../../services/AgencyService';
import { getAgencyUsersByRole, type AgencyUser } from '../../../services/AgencyUserService';
import { listBordereauxForUser } from '../../../services/BordereauService';
import { hasOperationPermission } from '../../../services/OperationPermissionService';
import {
  createServiceOperation,
  getServiceCategoryLabel,
  getUnifiedOperationsDataset,
  getWorkflowStateLabel,
} from '../../../services/ServiceOperationWorkflowService';
import { triggerSyncNow } from '../../../services/SyncWorker';
import type {
  Bordereau,
  Operation,
  OperationPriority,
  OperationProofType,
  OperationStatus,
  OperationType,
  ServiceOperationCategory,
  ServiceWorkflowState,
} from '../../../types/operation';
import {
  CONTROL_SEVERITY_STYLES,
  evaluateOperationControlState,
} from '../../../utils/internalControlVisuals';
import {
  BordereauxSection,
  OperationCustodyModal,
  RapprochementControlSection,
} from './OperationWorkflowPanels';

export type OperationSectionId =
  | 'depot_physique'
  | 'retrait_physique'
  | 'change_virtuel'
  | 'change_cash'
  | 'bordereaux'
  | 'historique'
  | 'rapprochement'
  | 'missions';

interface OperationModuleProps {
  onClose?: () => void;
  initialSection?: OperationSectionId;
}

const SERVICE_OPERATORS = [
  'Vodacom M-Pesa',
  'Airtel Money',
  'Orange Money',
  'Afrimoney',
  'Banque / EquityBCDC',
  'Rawbank / IlliCash',
  'Caisse Physique Ets AMANI',
];

const MISSION_TYPES: { value: OperationType; label: string }[] = [
  { value: 'mission', label: 'Mission' },
  { value: 'supervision', label: 'Supervision' },
  { value: 'approvisionnement', label: 'Approvisionnement' },
  { value: 'collecte', label: 'Collecte' },
  { value: 'paiement', label: 'Paiement' },
  { value: 'maintenance', label: 'Maintenance' },
  { value: 'autre', label: 'Autre' },
];

const PRIORITIES: { value: OperationPriority; label: string }[] = [
  { value: 'maintenant', label: 'Maintenant' },
  { value: 'tres_urgent', label: 'Très urgent' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'normal', label: 'Normal' },
  { value: 'attendre', label: 'À attendre' },
];

const MISSION_STATUS_LABELS: Record<OperationStatus, string> = {
  cree: 'Créée',
  envoye: 'Envoyée',
  recu: 'Reçue',
  valide: 'Validée',
  assigne: 'Assignée',
  en_cours: 'En cours',
  termine: 'Terminée',
  rejete: 'Rejetée',
  annule: 'Annulée',
  archive: 'Archivée',
};

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function generateMissionNumber(): string {
  const now = new Date();
  return `OP-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate(),
  ).padStart(2, '0')}-${String(now.getTime()).slice(-6)}`;
}

export default function OperationModule({
  onClose,
  initialSection,
}: OperationModuleProps) {
  const { user: currentUser } = useAuth();

  // Droits granulaires calculés pour l'utilisateur courant
  const canReceiveCash = hasOperationPermission(currentUser, 'op.receive_cash');
  const canCountCash = hasOperationPermission(currentUser, 'op.count_cash');
  const canExecDeposit = hasOperationPermission(currentUser, 'op.execute_deposit');
  const canExecWithdrawal = hasOperationPermission(currentUser, 'op.execute_withdrawal');
  const canExecVirtualFx = hasOperationPermission(currentUser, 'op.execute_virtual_exchange');
  const canExecCashFx = hasOperationPermission(currentUser, 'op.execute_cash_exchange');
  const canConfirmHandover = hasOperationPermission(currentUser, 'op.confirm_handover');
  const canPrepareBordereau = hasOperationPermission(currentUser, 'op.prepare_bordereau');
  const canTransmitBordereau = hasOperationPermission(currentUser, 'op.transmit_bordereau');
  const canPrintBordereau = hasOperationPermission(currentUser, 'op.print_bordereaux');
  const canViewTransactions = hasOperationPermission(currentUser, 'op.view_transactions');
  const canSupervise = hasOperationPermission(currentUser, 'op.supervise_validate');
  const canReconcile = hasOperationPermission(currentUser, 'op.reconcile');
  const canViewReports = hasOperationPermission(currentUser, 'op.view_reports');

  const isGlobalSupervisor =
    currentUser?.role === 'directeur_general' ||
    currentUser?.role === 'administrateur_systeme';
  const canManageMissions =
    isGlobalSupervisor || currentUser?.role === 'administrateur_agence';

  const visibleSections = useMemo(() => {
    const sections: Array<{
      id: OperationSectionId;
      label: string;
      icon: typeof ArrowDownToLine;
    }> = [];

    if (canExecDeposit || canReceiveCash || canSupervise) {
      sections.push({
        id: 'depot_physique',
        label: 'Dépôt physique',
        icon: ArrowDownToLine,
      });
    }
    if (canExecWithdrawal || canReceiveCash || canSupervise) {
      sections.push({
        id: 'retrait_physique',
        label: 'Retrait physique',
        icon: ArrowUpFromLine,
      });
    }
    if (canExecVirtualFx || canSupervise) {
      sections.push({
        id: 'change_virtuel',
        label: 'Change virtuel',
        icon: ArrowLeftRight,
      });
    }
    if (canExecCashFx || canReceiveCash || canSupervise) {
      sections.push({
        id: 'change_cash',
        label: 'Change Cash',
        icon: Banknote,
      });
    }
    if (canPrepareBordereau || canTransmitBordereau || canPrintBordereau || canSupervise) {
      sections.push({
        id: 'bordereaux',
        label: 'Bordereaux',
        icon: FileText,
      });
    }
    if (
      canViewTransactions ||
      canReceiveCash ||
      canCountCash ||
      canConfirmHandover ||
      canSupervise ||
      canExecDeposit ||
      canExecWithdrawal ||
      canExecVirtualFx ||
      canExecCashFx
    ) {
      sections.push({
        id: 'historique',
        label: 'Historique & suivi',
        icon: History,
      });
    }
    if (canReconcile || canSupervise || canViewReports) {
      sections.push({
        id: 'rapprochement',
        label: 'Rapprochement & contrôle',
        icon: ShieldCheck,
      });
    }
    if (canManageMissions) {
      sections.push({
        id: 'missions',
        label: 'Ordres de mission',
        icon: ClipboardCheck,
      });
    }
    return sections;
  }, [
    canExecDeposit,
    canExecWithdrawal,
    canExecVirtualFx,
    canExecCashFx,
    canReceiveCash,
    canCountCash,
    canConfirmHandover,
    canPrepareBordereau,
    canTransmitBordereau,
    canPrintBordereau,
    canViewTransactions,
    canSupervise,
    canReconcile,
    canViewReports,
    canManageMissions,
  ]);

  const [activeSection, setActiveSection] = useState<OperationSectionId>(() => {
    if (initialSection && visibleSections.some((s) => s.id === initialSection)) {
      return initialSection;
    }
    return visibleSections[0]?.id || 'historique';
  });

  useEffect(() => {
    if (visibleSections.length > 0 && !visibleSections.some((s) => s.id === activeSection)) {
      setActiveSection(visibleSections[0].id);
    }
  }, [visibleSections, activeSection]);

  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [selectedAgencyId, setSelectedAgencyId] = useState(currentUser?.agencyId || '');
  const [operations, setOperations] = useState<Operation[]>([]);
  const [bordereaux, setBordereaux] = useState<Bordereau[]>([]);
  const [smsOperations, setSmsOperations] = useState<LocalSmsOperation[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [inspectingOp, setInspectingOp] = useState<Operation | null>(null);

  // État formulaire des 4 opérations de service
  const [requestedByName, setRequestedByName] = useState('');
  const [beneficiaryPhone, setBeneficiaryPhone] = useState('');
  const [operatorName, setOperatorName] = useState('Vodacom M-Pesa');
  const [accountNumber, setAccountNumber] = useState('');
  const [targetOperatorName, setTargetOperatorName] = useState('Airtel Money');
  const [targetAccountNumber, setTargetAccountNumber] = useState('');
  const [amountSent, setAmountSent] = useState('');
  const [sentCurrency, setSentCurrency] = useState<'USD' | 'CDF'>('USD');
  const [amountReceived, setAmountReceived] = useState('');
  const [receivedCurrency, setReceivedCurrency] = useState<'USD' | 'CDF'>('USD');
  const [exchangeRate, setExchangeRate] = useState('');
  const [commissionAmount, setCommissionAmount] = useState('0');
  const [feeMode, setFeeMode] = useState<'cash_encaisse' | 'deduit_du_montant' | 'exonere'>(
    'cash_encaisse',
  );
  const [externalOperatorRef, setExternalOperatorRef] = useState('');
  const [proofType, setProofType] = useState<OperationProofType>('sms_operateur');
  const [proofReference, setProofReference] = useState('');
  const [proofNotes, setProofNotes] = useState('');
  const [locationLabel, setLocationLabel] = useState('');
  const [markCashReceived, setMarkCashReceived] = useState(false);
  const [markCashCounted, setMarkCashCounted] = useState(false);
  const [countedSummary, setCountedSummary] = useState('');
  const [executeNow, setExecuteNow] = useState(false);
  const [confirmHandoverNow, setConfirmHandoverNow] = useState(false);
  const [recordInStockLedger, setRecordInStockLedger] = useState(false);

  // Filtres Historique & Suivi
  const [historySearch, setHistorySearch] = useState('');
  const [historyCategory, setHistoryCategory] = useState<ServiceOperationCategory | 'all'>('all');
  const [historyState, setHistoryState] = useState<ServiceWorkflowState | 'all'>('all');

  // État Ordres de mission (préservé pour DG / Admin Agence / Admin Système)
  const [agents, setAgents] = useState<AgencyUser[]>([]);
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const [missionType, setMissionType] = useState<OperationType>('mission');
  const [missionTitle, setMissionTitle] = useState('');
  const [missionDesc, setMissionDesc] = useState('');
  const [missionPriority, setMissionPriority] = useState<OperationPriority>('normal');
  const [missionAmount, setMissionAmount] = useState('');
  const [missionCurrency, setMissionCurrency] = useState<'USD' | 'CDF'>('USD');

  const loadAllData = useCallback(async () => {
    if (!currentUser) return;
    setLoading(true);
    try {
      let agList = await getAgencies();
      if (
        currentUser.agencyId &&
        !agList.some((a) => a.id === currentUser.agencyId)
      ) {
        agList.push({ id: currentUser.agencyId, name: currentUser.agencyId });
      }
      if (!isGlobalSupervisor && currentUser.agencyId) {
        agList = agList.filter((a) => a.id === currentUser.agencyId);
      }
      agList.sort((a, b) => a.name.localeCompare(b.name));
      setAgencies(agList);

      const defaultAgId =
        selectedAgencyId || currentUser.agencyId || agList[0]?.id || 'siege';
      if (!selectedAgencyId && defaultAgId) {
        setSelectedAgencyId(defaultAgId);
      }

      const [ops, brds, sms] = await Promise.all([
        getUnifiedOperationsDataset(currentUser, {
          includeLegacyUnlinkedFinancialTx: false,
        }),
        listBordereauxForUser(currentUser),
        db.smsOperations.orderBy('receivedAt').reverse().limit(80).toArray(),
      ]);

      setOperations(ops);
      setBordereaux(brds);
      setSmsOperations(sms);
    } finally {
      setLoading(false);
    }
  }, [currentUser, isGlobalSupervisor, selectedAgencyId]);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  useEffect(() => {
    if (!selectedAgencyId || !canManageMissions) {
      setAgents([]);
      return;
    }
    void getAgencyUsersByRole(selectedAgencyId, 'agent')
      .then((res) => setAgents(res.filter((a) => a.status === 'active' && a.isApproved)))
      .catch(() => setAgents([]));
  }, [selectedAgencyId, canManageMissions]);

  // Ajustement intelligent devise cible par défaut selon l'onglet
  useEffect(() => {
    if (activeSection === 'change_cash' || activeSection === 'change_virtuel') {
      setReceivedCurrency(sentCurrency === 'USD' ? 'CDF' : 'USD');
    } else {
      setReceivedCurrency(sentCurrency);
    }
  }, [activeSection, sentCurrency]);

  const selectedAgency = agencies.find((a) => a.id === selectedAgencyId);
  const currentAgencyName = selectedAgency?.name || currentUser?.agencyId || 'Agence';

  const canExecuteCurrentCategory =
    (activeSection === 'depot_physique' && canExecDeposit) ||
    (activeSection === 'retrait_physique' && canExecWithdrawal) ||
    (activeSection === 'change_virtuel' && canExecVirtualFx) ||
    (activeSection === 'change_cash' && canExecCashFx);

  const handleSubmitServiceOperation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    if (
      activeSection !== 'depot_physique' &&
      activeSection !== 'retrait_physique' &&
      activeSection !== 'change_virtuel' &&
      activeSection !== 'change_cash'
    ) {
      return;
    }

    setFeedback(null);
    setSaving(true);
    try {
      const parsedSent = Number(amountSent);
      const parsedReceived = amountReceived.trim() ? Number(amountReceived) : parsedSent;
      const parsedRate = exchangeRate.trim() ? Number(exchangeRate) : null;
      const parsedComm = commissionAmount.trim() ? Number(commissionAmount) : 0;

      const outcome = await createServiceOperation(
        {
          serviceCategory: activeSection,
          agencyId: selectedAgencyId || currentUser.agencyId || 'siege',
          agencyName: currentAgencyName,
          locationLabel: locationLabel.trim() || currentAgencyName,
          requestedByName,
          beneficiaryPhone: beneficiaryPhone.trim() || accountNumber.trim() || null,
          operatorName:
            activeSection === 'change_cash' ? 'Caisse Physique Ets AMANI' : operatorName,
          accountNumber: accountNumber.trim() || undefined,
          targetOperatorName:
            activeSection === 'change_virtuel' ? targetOperatorName : null,
          targetAccountNumber:
            activeSection === 'change_virtuel' ? targetAccountNumber.trim() || null : null,
          amountSent: parsedSent,
          sentCurrency,
          amountReceived: parsedReceived,
          receivedCurrency,
          exchangeRate: parsedRate,
          commissionAmount: parsedComm,
          commissionCurrency: sentCurrency,
          feeMode,
          externalOperatorRef: externalOperatorRef.trim() || null,
          proofType: proofReference.trim() ? proofType : null,
          proofReference: proofReference.trim() || null,
          proofNotes: proofNotes.trim() || null,
          markCashReceived: canReceiveCash && markCashReceived,
          markCashCounted: canCountCash && markCashCounted,
          countedDenominationsSummary: countedSummary.trim() || null,
          executeNow: canExecuteCurrentCategory && executeNow,
          confirmHandoverNow: canExecuteCurrentCategory && executeNow && canConfirmHandover && confirmHandoverNow,
          recordInStockLedger,
        },
        currentUser,
      );

      void triggerSyncNow();
      await loadAllData();

      setRequestedByName('');
      setBeneficiaryPhone('');
      setAccountNumber('');
      setTargetAccountNumber('');
      setAmountSent('');
      setAmountReceived('');
      setCommissionAmount('0');
      setExternalOperatorRef('');
      setProofReference('');
      setProofNotes('');
      setCountedSummary('');

      const warningSuffix = outcome.stockWarning ? ` (${outcome.stockWarning})` : '';
      setFeedback({
        type: 'success',
        text: `Opération ${outcome.operation.operationNumber} enregistrée — État : ${getWorkflowStateLabel(
          outcome.operation.workflowState,
        )}.${warningSuffix}`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de l’enregistrement.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateMission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setFeedback(null);
    if (!missionTitle.trim() || !missionDesc.trim() || selectedAgentIds.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Renseignez le titre, les instructions et sélectionnez au moins un agent.',
      });
      return;
    }

    setSaving(true);
    try {
      const now = Date.now();
      const opId = generateId('operation');
      const opNum = generateMissionNumber();
      const chosenAgents = agents.filter((a) => selectedAgentIds.includes(a.uid));
      const parsedAmt = missionAmount.trim() ? Number(missionAmount) : undefined;

      const op: Operation = {
        id: opId,
        operationNumber: opNum,
        type: missionType,
        serviceCategory: 'mission_interne',
        workflowState: 'en_attente',
        title: missionTitle.trim(),
        description: missionDesc.trim(),
        priority: missionPriority,
        status: 'cree',
        agencyId: selectedAgencyId || currentUser.agencyId || 'siege',
        agencyName: currentAgencyName,
        assignedAgentIds: chosenAgents.map((a) => a.uid),
        assignedAgentNames: chosenAgents.map((a) => a.displayName),
        createdBy: currentUser.uid,
        createdByName: currentUser.displayName,
        createdByRole:
          currentUser.role === 'administrateur_agence'
            ? 'administrateur_agence'
            : currentUser.role === 'administrateur_systeme'
              ? 'administrateur_systeme'
              : 'directeur_general',
        createdAt: now,
        updatedAt: now,
        amount: parsedAmt,
        currency: parsedAmt !== undefined ? missionCurrency : undefined,
        syncStatus: 'pending',
        lastSyncError: null,
      };

      await db.operations.put(op);
      for (const ag of chosenAgents) {
        const assignId = generateId('assignment');
        await db.operationAssignments.put({
          id: assignId,
          operationId: opId,
          operationNumber: opNum,
          agencyId: op.agencyId,
          agentId: ag.uid,
          agentName: ag.displayName,
          agentFunction: ag.function,
          assignedBy: currentUser.uid,
          assignedByName: currentUser.displayName,
          status: 'propose',
          progress: 0,
          createdAt: now,
          updatedAt: now,
          syncStatus: 'pending',
        });
        await db.syncQueue.add({
          entity: 'operationAssignment',
          entityId: assignId,
          operation: 'create',
          attempts: 0,
          lastError: null,
          status: 'pending',
          createdAt: now,
          updatedAt: now,
        });
      }
      await db.syncQueue.add({
        entity: 'operation',
        entityId: opId,
        operation: 'create',
        attempts: 0,
        lastError: null,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });

      void triggerSyncNow();
      await loadAllData();
      setMissionTitle('');
      setMissionDesc('');
      setMissionAmount('');
      setSelectedAgentIds([]);
      setFeedback({ type: 'success', text: `Ordre de mission ${opNum} affecté.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erreur création mission.',
      });
    } finally {
      setSaving(false);
    }
  };

  const filteredHistoryOps = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return operations.filter((op) => {
      if (historyCategory !== 'all' && (op.serviceCategory || 'mission_interne') !== historyCategory) {
        return false;
      }
      if (historyState !== 'all' && op.workflowState !== historyState) {
        return false;
      }
      if (!q) return true;
      return (
        op.operationNumber.toLowerCase().includes(q) ||
        op.title.toLowerCase().includes(q) ||
        (op.requestedByName || '').toLowerCase().includes(q) ||
        (op.executedByName || '').toLowerCase().includes(q) ||
        (op.operatorName || '').toLowerCase().includes(q) ||
        (op.bordereauNumber || '').toLowerCase().includes(q)
      );
    });
  }, [operations, historyCategory, historyState, historySearch]);

  if (visibleSections.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
        <Lock className="mx-auto h-8 w-8 text-slate-400 mb-3" />
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          Module Opérations — Aucune permission opérationnelle activée
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Les accès au Module Opérations dépendent strictement des droits accordés par votre hiérarchie (réception, comptage, exécution, bordereaux, supervision ou rapprochement).
        </p>
      </div>
    );
  }

  const isServiceFormSection =
    activeSection === 'depot_physique' ||
    activeSection === 'retrait_physique' ||
    activeSection === 'change_virtuel' ||
    activeSection === 'change_cash';

  return (
    <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
      {/* En-tête du Module Opérations */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
            WORKFLOWS, TRAÇABILITÉ &amp; BORDEREAUX
          </p>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            Module Opérations ({operations.length})
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAllData()}
            className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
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
      </header>

      {/* Onglets de catégories autorisées */}
      <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-4 py-2 overflow-x-auto print:hidden">
        <div className="flex items-center gap-1.5">
          {visibleSections.map((sec) => {
            const Icon = sec.icon;
            const active = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveSection(sec.id)}
                className={`whitespace-nowrap shrink-0 min-h-[42px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg px-3 py-2 sm:py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#0B192C] text-white dark:bg-[#C58B39] dark:text-[#0B192C] shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {sec.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-4 p-4 sm:p-5 bg-slate-50/40 dark:bg-slate-950/30">
        {feedback && (
          <div
            className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs font-medium print:hidden ${
              feedback.type === 'success'
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                : 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300'
            }`}
          >
            {feedback.type === 'success' ? (
              <Check className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <p className="flex-1">{feedback.text}</p>
          </div>
        )}

        {/* Formulaires des 4 opérations financières de service */}
        {isServiceFormSection && (
          <form
            onSubmit={(e) => void handleSubmitServiceOperation(e)}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 print:hidden"
          >
            <div className="border-b border-slate-100 dark:border-slate-800 pb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {getServiceCategoryLabel(activeSection)} — Enregistrement &amp; Traçabilité
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {activeSection === 'depot_physique' &&
                    'Réception de cash au guichet, comptage et envoi vers Mobile Money / compte.'}
                  {activeSection === 'retrait_physique' &&
                    'Réception du transfert virtuel / code et décaissement cash au bénéficiaire.'}
                  {activeSection === 'change_virtuel' &&
                    'Conversion ou transfert entre opérateurs virtuels / devises (USD ↔ CDF).'}
                  {activeSection === 'change_cash' &&
                    'Change physique direct au guichet (billets contre billets USD ↔ CDF).'}
                </p>
              </div>
              {agencies.length > 1 && (
                <select
                  value={selectedAgencyId}
                  onChange={(e) => setSelectedAgencyId(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-white"
                >
                  {agencies.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Client / Abonné demandeur *
                </label>
                <input
                  type="text"
                  value={requestedByName}
                  onChange={(e) => setRequestedByName(e.target.value)}
                  placeholder="Nom complet du demandeur"
                  required
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Téléphone / Bénéficiaire
                </label>
                <input
                  type="text"
                  value={beneficiaryPhone}
                  onChange={(e) => setBeneficiaryPhone(e.target.value)}
                  placeholder="+243..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Guichet / Lieu d&apos;exécution
                </label>
                <input
                  type="text"
                  value={locationLabel}
                  onChange={(e) => setLocationLabel(e.target.value)}
                  placeholder={currentAgencyName}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>

              {activeSection !== 'change_cash' && (
                <>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                      Réseau / Compte utilisé
                    </label>
                    <select
                      value={operatorName}
                      onChange={(e) => setOperatorName(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white"
                    >
                      {SERVICE_OPERATORS.map((op) => (
                        <option key={op} value={op}>
                          {op}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                      N° Compte / Téléphone opérateur
                    </label>
                    <input
                      type="text"
                      value={accountNumber}
                      onChange={(e) => setAccountNumber(e.target.value)}
                      placeholder="Ex. 081XXXXXXX"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </>
              )}

              {activeSection === 'change_virtuel' && (
                <>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                      Réseau / Compte destination
                    </label>
                    <select
                      value={targetOperatorName}
                      onChange={(e) => setTargetOperatorName(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-white"
                    >
                      {SERVICE_OPERATORS.map((op) => (
                        <option key={op} value={op}>
                          {op}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                      Compte destination
                    </label>
                    <input
                      type="text"
                      value={targetAccountNumber}
                      onChange={(e) => setTargetAccountNumber(e.target.value)}
                      placeholder="Compte crédité"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Montant engagé / envoyé *
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={amountSent}
                    onChange={(e) => setAmountSent(e.target.value)}
                    placeholder="0.00"
                    required
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs tabular-nums text-slate-900 dark:text-white"
                  />
                  <select
                    value={sentCurrency}
                    onChange={(e) => setSentCurrency(e.target.value as 'USD' | 'CDF')}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    <option value="USD">USD</option>
                    <option value="CDF">CDF</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Montant reçu / remis
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={amountReceived}
                    onChange={(e) => setAmountReceived(e.target.value)}
                    placeholder={amountSent || '0.00'}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs tabular-nums text-slate-900 dark:text-white"
                  />
                  <select
                    value={receivedCurrency}
                    onChange={(e) => setReceivedCurrency(e.target.value as 'USD' | 'CDF')}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    <option value="USD">USD</option>
                    <option value="CDF">CDF</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Commission ({sentCurrency}) &amp; Mode
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={commissionAmount}
                    onChange={(e) => setCommissionAmount(e.target.value)}
                    className="w-1/2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-xs tabular-nums text-slate-900 dark:text-white"
                  />
                  <select
                    value={feeMode}
                    onChange={(e) =>
                      setFeeMode(
                        e.target.value as 'cash_encaisse' | 'deduit_du_montant' | 'exonere',
                      )
                    }
                    className="w-1/2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-2 text-[11px] font-semibold text-slate-900 dark:text-white"
                  >
                    <option value="cash_encaisse">Cash encaissé</option>
                    <option value="deduit_du_montant">Déduit</option>
                    <option value="exonere">Exonéré</option>
                  </select>
                </div>
              </div>

              {(activeSection === 'change_virtuel' || activeSection === 'change_cash') && (
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                    Taux appliqué
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={exchangeRate}
                    onChange={(e) => setExchangeRate(e.target.value)}
                    placeholder="Ex. 2850"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs tabular-nums text-slate-900 dark:text-white"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Type &amp; Référence de preuve
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={proofType}
                    onChange={(e) => setProofType(e.target.value as OperationProofType)}
                    className="w-1/2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-2 text-[11px] text-slate-900 dark:text-white"
                  >
                    <option value="sms_operateur">SMS opérateur</option>
                    <option value="recu_caisse">Reçu caisse</option>
                    <option value="bordereau">Bordereau</option>
                    <option value="capture_transfert">Capture transfert</option>
                    <option value="signature_client">Signature client</option>
                  </select>
                  <input
                    type="text"
                    value={proofReference}
                    onChange={(e) => setProofReference(e.target.value)}
                    placeholder="ID SMS / Reçu"
                    className="w-1/2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  Référence externe opérateur
                </label>
                <input
                  type="text"
                  value={externalOperatorRef}
                  onChange={(e) => setExternalOperatorRef(e.target.value)}
                  placeholder="Ex. MP261130.1245..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {/* Étapes conditionnelles selon les permissions exactes de l'utilisateur */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Étapes de chaîne de responsabilité activées pour votre profil
              </p>
              <div className="flex flex-wrap gap-2 text-xs">
                {canReceiveCash && (
                  <label className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 sm:border-0 sm:bg-transparent sm:p-0 font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={markCashReceived}
                      onChange={(e) => setMarkCashReceived(e.target.checked)}
                      className="h-4 w-4"
                    />
                    Fonds physiques reçus
                  </label>
                )}
                {canCountCash && (
                  <label className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 sm:border-0 sm:bg-transparent sm:p-0 font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={markCashCounted}
                      onChange={(e) => setMarkCashCounted(e.target.checked)}
                      className="h-4 w-4"
                    />
                    Fonds comptés et vérifiés
                  </label>
                )}
                {canExecuteCurrentCategory && (
                  <label className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 sm:border-0 sm:bg-transparent sm:p-0 font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={executeNow}
                      onChange={(e) => setExecuteNow(e.target.checked)}
                      className="h-4 w-4"
                    />
                    Exécuter la transaction immédiatement
                  </label>
                )}
                {canExecuteCurrentCategory && executeNow && canConfirmHandover && (
                  <label className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 sm:border-0 sm:bg-transparent sm:p-0 font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmHandoverNow}
                      onChange={(e) => setConfirmHandoverNow(e.target.checked)}
                      className="h-4 w-4"
                    />
                    Confirmer la remise effective au bénéficiaire
                  </label>
                )}
                {canExecuteCurrentCategory && executeNow && currentUser?.role === 'agent' && (
                  <label className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 sm:border-0 sm:bg-transparent sm:p-0 font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={recordInStockLedger}
                      onChange={(e) => setRecordInStockLedger(e.target.checked)}
                      className="h-4 w-4"
                    />
                    Imputer sur mon stock guichet (Grand Livre)
                  </label>
                )}
              </div>

              {canCountCash && markCashCounted && (
                <input
                  type="text"
                  value={countedSummary}
                  onChange={(e) => setCountedSummary(e.target.value)}
                  placeholder="Détail des coupures comptées (ex: 5x100$ + 2x50$)"
                  className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 sm:py-1.5 text-xs"
                />
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-5 py-2.5 sm:py-2 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-95 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                {saving ? 'Enregistrement...' : 'Enregistrer l’opération'}
              </button>
            </div>
          </form>
        )}

        {/* Section 5 : Bordereaux */}
        {activeSection === 'bordereaux' && (
          <BordereauxSection
            operations={operations}
            bordereaux={bordereaux}
            agencyId={selectedAgencyId || currentUser?.agencyId || 'siege'}
            agencyName={currentAgencyName}
            currentUser={currentUser}
            onReload={loadAllData}
            onNotify={(type, text) => setFeedback({ type, text })}
          />
        )}

        {/* Section 6 : Historique & Suivi */}
        {activeSection === 'historique' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Rechercher par numéro, client, agent, réseau, bordereau..."
                  className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-8 pr-3 py-2 sm:py-1.5 text-xs text-slate-900 dark:text-white outline-none"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <select
                  value={historyCategory}
                  onChange={(e) =>
                    setHistoryCategory(e.target.value as ServiceOperationCategory | 'all')
                  }
                  className="min-h-[42px] sm:min-h-0 flex-1 sm:flex-none rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 sm:py-1.5 text-xs font-semibold"
                >
                  <option value="all">Toutes catégories</option>
                  <option value="depot_physique">Dépôt physique</option>
                  <option value="retrait_physique">Retrait physique</option>
                  <option value="change_virtuel">Change virtuel</option>
                  <option value="change_cash">Change Cash</option>
                  <option value="mission_interne">Missions</option>
                </select>
                <select
                  value={historyState}
                  onChange={(e) =>
                    setHistoryState(e.target.value as ServiceWorkflowState | 'all')
                  }
                  className="min-h-[42px] sm:min-h-0 flex-1 sm:flex-none rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 sm:py-1.5 text-xs font-semibold"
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

            {filteredHistoryOps.length === 0 ? (
              <div className="py-10 text-center">
                <ClipboardCheck className="mx-auto h-7 w-7 text-slate-300 mb-2" />
                <p className="text-xs text-slate-500">Aucune opération enregistrée.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredHistoryOps.map((op) => {
                  const opEval = evaluateOperationControlState(op, currentUser);
                  return (
                  <div
                    key={op.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold text-slate-900 dark:text-white">
                          {op.operationNumber}
                        </span>
                        <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                          {getServiceCategoryLabel(op.serviceCategory)}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold border ${
                            CONTROL_SEVERITY_STYLES[opEval.severity].badge
                          }`}
                        >
                          {op.workflowState
                            ? getWorkflowStateLabel(op.workflowState)
                            : MISSION_STATUS_LABELS[op.status]}
                        </span>
                        {op.bordereauNumber && (
                          <span className="rounded bg-[#0B192C]/10 dark:bg-[#C58B39]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0B192C] dark:text-[#E5B46A]">
                            {op.bordereauNumber}
                          </span>
                        )}
                      </div>
                      <p className="font-semibold text-slate-800 dark:text-slate-100">
                        {op.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <ActorBadge
                          uid={op.requestedByUid || op.createdBy}
                          name={op.requestedByName || op.createdByName}
                          prefixLabel="Demandeur :"
                          size="xxs"
                          maxNameLength={16}
                          className="text-slate-700 dark:text-slate-200"
                        />
                        {op.receivedByName && (
                          <ActorBadge
                            uid={op.receivedByUid}
                            name={op.receivedByName}
                            prefixLabel="· Reçu :"
                            size="xxs"
                            maxNameLength={14}
                          />
                        )}
                        {op.countedByName && (
                          <ActorBadge
                            uid={op.countedByUid}
                            name={op.countedByName}
                            prefixLabel="· Compté :"
                            size="xxs"
                            maxNameLength={14}
                          />
                        )}
                        {op.executedByName && (
                          <ActorBadge
                            uid={op.executedByUid}
                            name={op.executedByName}
                            prefixLabel="· Exécuté :"
                            size="xxs"
                            maxNameLength={14}
                          />
                        )}
                        {op.handedOverByName && (
                          <ActorBadge
                            uid={op.handedOverByUid}
                            name={op.handedOverByName}
                            prefixLabel="· Remis :"
                            size="xxs"
                            maxNameLength={14}
                          />
                        )}
                      </div>
                      <OperationWorkflowStepper operation={op} currentUser={currentUser} compact />
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                      <span className="font-black text-sm tabular-nums text-slate-900 dark:text-white">
                        {(op.amountSent ?? op.amount ?? 0).toLocaleString('fr-FR')}{' '}
                        {op.sentCurrency ?? op.currency ?? 'USD'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setInspectingOp(op)}
                        className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 sm:px-2.5 sm:py-1 text-xs sm:text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Eye className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                        Traçabilité &amp; Actions
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Section 7 : Rapprochement & Contrôle */}
        {activeSection === 'rapprochement' && (
          <RapprochementControlSection
            operations={operations}
            smsOperations={smsOperations}
            currentUser={currentUser}
            onReload={loadAllData}
            onNotify={(type, text) => setFeedback({ type, text })}
            onInspectOperation={(op) => setInspectingOp(op)}
          />
        )}

        {/* Section 8 : Ordres de mission (préservée pour DG & Admin Agence) */}
        {activeSection === 'missions' && canManageMissions && (
          <form
            onSubmit={(e) => void handleCreateMission(e)}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 print:hidden"
          >
            <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <Plus className="h-4 w-4 text-blue-600" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Nouvel ordre de mission interne / supervision
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                  Agence *
                </label>
                <select
                  value={selectedAgencyId}
                  onChange={(e) => setSelectedAgencyId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                >
                  {agencies.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                  Type de mission
                </label>
                <select
                  value={missionType}
                  onChange={(e) => setMissionType(e.target.value as OperationType)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                >
                  {MISSION_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                  Titre *
                </label>
                <input
                  type="text"
                  value={missionTitle}
                  onChange={(e) => setMissionTitle(e.target.value)}
                  placeholder="Ex. Contrôle coffre ou dépôt banque"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                />
              </div>
              <div className="flex gap-2">
                <div className="flex-1">
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Priorité
                  </label>
                  <select
                    value={missionPriority}
                    onChange={(e) => setMissionPriority(e.target.value as OperationPriority)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex-1">
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Montant
                  </label>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      value={missionAmount}
                      onChange={(e) => setMissionAmount(e.target.value)}
                      placeholder="0"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-2 text-xs tabular-nums"
                    />
                    <select
                      value={missionCurrency}
                      onChange={(e) => setMissionCurrency(e.target.value as 'USD' | 'CDF')}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-1.5 text-xs font-bold"
                    >
                      <option value="USD">USD</option>
                      <option value="CDF">CDF</option>
                    </select>
                  </div>
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                  Instructions *
                </label>
                <textarea
                  rows={2}
                  value={missionDesc}
                  onChange={(e) => setMissionDesc(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div>
              <p className="text-[11px] font-bold uppercase text-slate-500 mb-2">
                Agents affectés ({selectedAgentIds.length})
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {agents.map((ag) => {
                  const selected = selectedAgentIds.includes(ag.uid);
                  return (
                    <button
                      key={ag.uid}
                      type="button"
                      onClick={() =>
                        setSelectedAgentIds((prev) =>
                          prev.includes(ag.uid)
                            ? prev.filter((id) => id !== ag.uid)
                            : [...prev, ag.uid],
                        )
                      }
                      className={`flex min-h-[44px] sm:min-h-0 items-center gap-2 rounded-lg border p-2.5 sm:p-2 text-left text-xs ${
                        selected
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <UserAvatar name={ag.displayName} photoURL={ag.photoURL} size="xs" />
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{ag.displayName}</p>
                        <p className="text-[10px] text-slate-500 truncate">{ag.function || 'Agent'}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-4 py-2.5 sm:py-2 text-xs font-bold text-white dark:text-[#0B192C]"
              >
                Créer et affecter l&apos;ordre de mission
              </button>
            </div>
          </form>
        )}
      </div>

      {inspectingOp && (
        <OperationCustodyModal
          operation={inspectingOp}
          currentUser={currentUser}
          onClose={() => setInspectingOp(null)}
          onUpdated={loadAllData}
          onNotify={(type, text) => setFeedback({ type, text })}
        />
      )}
    </div>
  );
}
