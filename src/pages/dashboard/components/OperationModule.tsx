import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Banknote,
  Check,
  ClipboardCheck,
  Eye,
  FileDown,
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
import { CheckboxOtherOption, SelectWithOther } from '../../../components/common/FormChoiceControls';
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
import {
  exportOperationsReportPdf,
  exportSingleOperationPdf,
} from '../../../services/PdfExportService';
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
  appendCustomPrecision,
  mergeCheckedItemsWithCustom,
} from '../../../utils/customFormChoices';
import ExchangeOperationWizard from '../../../components/exchange/ExchangeOperationWizard';
import {
  BordereauxSection,
  OperationCustodyModal,
  RapprochementControlSection,
} from './OperationWorkflowPanels';

export type OperationSectionId =
  | 'depot_physique'
  | 'retrait_physique'
  | 'change_virtuel'
  | 'achat_virtuel'
  | 'vente_virtuelle'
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
      sections.push({
        id: 'achat_virtuel',
        label: 'Achat virtuel',
        icon: ArrowDownToLine,
      });
      sections.push({
        id: 'vente_virtuelle',
        label: 'Vente virtuelle',
        icon: ArrowUpFromLine,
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
  const [exportingPdf, setExportingPdf] = useState<string | null>(null);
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
  const [feeModeCustomActive, setFeeModeCustomActive] = useState(false);
  const [feeModeCustom, setFeeModeCustom] = useState('');
  const [externalOperatorRef, setExternalOperatorRef] = useState('');
  const [proofType, setProofType] = useState<OperationProofType>('sms_operateur');
  const [proofTypeCustomActive, setProofTypeCustomActive] = useState(false);
  const [proofTypeCustom, setProofTypeCustom] = useState('');
  const [proofReference, setProofReference] = useState('');
  const [proofNotes, setProofNotes] = useState('');
  const [locationLabel, setLocationLabel] = useState('');
  const [markCashReceived, setMarkCashReceived] = useState(false);
  const [markCashCounted, setMarkCashCounted] = useState(false);
  const [countedSummary, setCountedSummary] = useState('');
  const [executeNow, setExecuteNow] = useState(false);
  const [confirmHandoverNow, setConfirmHandoverNow] = useState(false);
  const [recordInStockLedger, setRecordInStockLedger] = useState(false);
  const [otherStepEnabled, setOtherStepEnabled] = useState(false);
  const [otherStepLabel, setOtherStepLabel] = useState('');

  // Filtres Historique & Suivi
  const [historySearch, setHistorySearch] = useState('');
  const [historyCategory, setHistoryCategory] = useState<ServiceOperationCategory | 'all'>('all');
  const [historyState, setHistoryState] = useState<ServiceWorkflowState | 'all'>('all');

  // État Ordres de mission (préservé pour DG / Admin Agence / Admin Système)
  const [agents, setAgents] = useState<AgencyUser[]>([]);
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const [otherAgentEnabled, setOtherAgentEnabled] = useState(false);
  const [otherAgentName, setOtherAgentName] = useState('');
  const [missionType, setMissionType] = useState<OperationType>('mission');
  const [missionTypeCustomActive, setMissionTypeCustomActive] = useState(false);
  const [missionTypeCustom, setMissionTypeCustom] = useState('');
  const [missionTitle, setMissionTitle] = useState('');
  const [missionDesc, setMissionDesc] = useState('');
  const [missionPriority, setMissionPriority] = useState<OperationPriority>('normal');
  const [missionPriorityCustomActive, setMissionPriorityCustomActive] = useState(false);
  const [missionPriorityCustom, setMissionPriorityCustom] = useState('');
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

      let combinedProofNotes = proofNotes.trim();
      if (feeModeCustomActive && feeModeCustom.trim()) {
        combinedProofNotes = appendCustomPrecision(combinedProofNotes, 'Mode frais', feeModeCustom);
      }
      if (proofTypeCustomActive && proofTypeCustom.trim()) {
        combinedProofNotes = appendCustomPrecision(combinedProofNotes, 'Type de preuve', proofTypeCustom);
      }
      if (otherStepEnabled && otherStepLabel.trim()) {
        combinedProofNotes = appendCustomPrecision(
          combinedProofNotes,
          'Vérification / Étape',
          otherStepLabel,
        );
      }

      const hasCustomProof = proofTypeCustomActive && proofTypeCustom.trim().length > 0;

      const outcome = await createServiceOperation(
        {
          serviceCategory: activeSection,
          agencyId: selectedAgencyId || currentUser.agencyId || 'siege',
          agencyName: currentAgencyName,
          locationLabel: locationLabel.trim() || currentAgencyName,
          requestedByName,
          beneficiaryPhone: beneficiaryPhone.trim() || accountNumber.trim() || null,
          operatorName:
            activeSection === 'change_cash'
              ? 'Caisse Physique Ets AMANI'
              : operatorName.trim() || 'Vodacom M-Pesa',
          accountNumber: accountNumber.trim() || undefined,
          targetOperatorName:
            activeSection === 'change_virtuel'
              ? targetOperatorName.trim() || 'Airtel Money'
              : null,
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
          proofType: proofReference.trim() || hasCustomProof ? (proofTypeCustomActive ? 'autre' : proofType) : null,
          proofReference: proofReference.trim() || null,
          proofNotes: combinedProofNotes || null,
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
      setFeeModeCustomActive(false);
      setFeeModeCustom('');
      setProofTypeCustomActive(false);
      setProofTypeCustom('');
      setOtherStepEnabled(false);
      setOtherStepLabel('');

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
    if (
      !missionTitle.trim() ||
      !missionDesc.trim() ||
      (selectedAgentIds.length === 0 && !(otherAgentEnabled && otherAgentName.trim()))
    ) {
      setFeedback({
        type: 'error',
        text: 'Renseignez le titre, les instructions et sélectionnez au moins un agent ou précisez un intervenant.',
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
      let enrichedDesc = missionDesc.trim();
      if (missionTypeCustomActive && missionTypeCustom.trim()) {
        enrichedDesc = appendCustomPrecision(enrichedDesc, 'Type de mission', missionTypeCustom);
      }
      if (missionPriorityCustomActive && missionPriorityCustom.trim()) {
        enrichedDesc = appendCustomPrecision(enrichedDesc, 'Priorité', missionPriorityCustom);
      }
      if (otherAgentEnabled && otherAgentName.trim()) {
        enrichedDesc = appendCustomPrecision(enrichedDesc, 'Intervenant externe', otherAgentName);
      }
      const allAssignedNames = mergeCheckedItemsWithCustom(
        chosenAgents.map((a) => a.displayName),
        otherAgentEnabled,
        otherAgentName,
      );

      const op: Operation = {
        id: opId,
        operationNumber: opNum,
        type: missionTypeCustomActive ? 'autre' : missionType,
        serviceCategory: 'mission_interne',
        workflowState: 'en_attente',
        title: missionTitle.trim(),
        description: enrichedDesc,
        priority: missionPriority,
        status: 'cree',
        agencyId: selectedAgencyId || currentUser.agencyId || 'siege',
        agencyName: currentAgencyName,
        assignedAgentIds: chosenAgents.map((a) => a.uid),
        assignedAgentNames: allAssignedNames,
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
      setMissionTypeCustomActive(false);
      setMissionTypeCustom('');
      setMissionPriorityCustomActive(false);
      setMissionPriorityCustom('');
      setOtherAgentEnabled(false);
      setOtherAgentName('');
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

  const isExchangeWizardSection =
    activeSection === 'change_virtuel' ||
    activeSection === 'achat_virtuel' ||
    activeSection === 'vente_virtuelle' ||
    activeSection === 'change_cash';

  const isServiceFormSection =
    activeSection === 'depot_physique' ||
    activeSection === 'retrait_physique';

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

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              const list = activeSection === 'historique' ? filteredHistoryOps : operations;
              if (list.length === 0 || exportingPdf) return;
              setExportingPdf('all');
              try {
                const { filename } = await exportOperationsReportPdf(list, {
                  user: currentUser,
                  filterDescription:
                    activeSection === 'historique' && (historyCategory !== 'all' || historyState !== 'all' || historySearch.trim())
                      ? `Filtres actifs · ${historyCategory !== 'all' ? getServiceCategoryLabel(historyCategory) : 'Toutes catégories'} · ${historyState !== 'all' ? getWorkflowStateLabel(historyState) : 'Tous états'}`
                      : undefined,
                });
                setFeedback({ type: 'success', text: `Rapport PDF téléchargé : ${filename}` });
              } catch (err) {
                setFeedback({
                  type: 'error',
                  text: err instanceof Error ? err.message : 'Erreur lors de la génération du PDF.',
                });
              } finally {
                setExportingPdf(null);
              }
            }}
            disabled={
              (activeSection === 'historique' ? filteredHistoryOps.length : operations.length) === 0 ||
              exportingPdf !== null
            }
            className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-[#C58B39] px-3 py-2 sm:py-1.5 text-xs font-bold text-white dark:text-[#0B192C] hover:opacity-90 disabled:opacity-50"
          >
            <FileDown className="h-3.5 w-3.5" />
            {exportingPdf === 'all' ? 'Génération...' : 'Rapport PDF'}
          </button>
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

        {/* Assistant 6 étapes pour Change virtuel, Achat/Vente virtuel & Change Cash (marge CDF/USD) */}
        {isExchangeWizardSection && (
          <ExchangeOperationWizard
            initialMechanism={activeSection}
            user={currentUser}
            selectedAgencyId={selectedAgencyId}
            selectedAgencyName={
              agencies.find((a) => a.id === selectedAgencyId)?.name || currentUser?.agencyId || 'Agence'
            }
            onSuccess={async () => {
              await loadAllData();
            }}
          />
        )}

        {/* Formulaires des opérations de caisse (Dépôt / Retrait physique) */}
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

              <div>
                <SelectWithOther
                  label="Réseau / Compte utilisé"
                  value={operatorName}
                  onChange={setOperatorName}
                  options={SERVICE_OPERATORS.map((op) => ({ value: op, label: op }))}
                  mode="free"
                  otherButtonLabel="+"
                  otherPlaceholder="Ex. Banque commerciale, Western Union, caisse partenaire..."
                  helperText="Choisissez un opérateur ou cliquez sur + pour saisir un autre réseau."
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  N° Compte / Téléphone opérateur
                </label>
                <input
                  type="text"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder="Ex. 081XXXXXXX"
                  className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>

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
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Commission ({sentCurrency}) &amp; Mode de perception
                </label>
                <div className="space-y-1.5">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={commissionAmount}
                    onChange={(e) => setCommissionAmount(e.target.value)}
                    placeholder="Montant commission"
                    className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-xs tabular-nums text-slate-900 dark:text-white"
                  />
                  <SelectWithOther
                    value={feeMode}
                    onChange={(val) =>
                      setFeeMode(val as 'cash_encaisse' | 'deduit_du_montant' | 'exonere')
                    }
                    options={[
                      { value: 'cash_encaisse', label: 'Cash encaissé' },
                      { value: 'deduit_du_montant', label: 'Déduit du montant' },
                      { value: 'exonere', label: 'Exonéré' },
                    ]}
                    mode="enum"
                    customActive={feeModeCustomActive}
                    onCustomActiveChange={setFeeModeCustomActive}
                    customValue={feeModeCustom}
                    onCustomValueChange={setFeeModeCustom}
                    otherButtonLabel="+"
                    otherPlaceholder="Précisez un autre mode de frais (ex: différé fin de mois)..."
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Type &amp; Référence de preuve
                </label>
                <div className="space-y-1.5">
                  <SelectWithOther
                    value={proofType}
                    onChange={(val) => setProofType(val as OperationProofType)}
                    options={[
                      { value: 'sms_operateur', label: 'SMS opérateur' },
                      { value: 'recu_caisse', label: 'Reçu caisse' },
                      { value: 'bordereau', label: 'Bordereau' },
                      { value: 'capture_transfert', label: 'Capture transfert' },
                      { value: 'signature_client', label: 'Signature client' },
                    ]}
                    mode="enum"
                    customActive={proofTypeCustomActive}
                    onCustomActiveChange={(active) => {
                      setProofTypeCustomActive(active);
                      if (active) setProofType('autre');
                    }}
                    customValue={proofTypeCustom}
                    onCustomValueChange={setProofTypeCustom}
                    otherButtonLabel="+"
                    otherPlaceholder="Autre type de justificatif (ex: décharge signée, vidéo)..."
                  />
                  <input
                    type="text"
                    value={proofReference}
                    onChange={(e) => setProofReference(e.target.value)}
                    placeholder="Référence ID SMS / Reçu"
                    className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-xs text-slate-900 dark:text-white"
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

              <CheckboxOtherOption
                checked={otherStepEnabled}
                onToggle={(checked) => {
                  setOtherStepEnabled(checked);
                  if (!checked) setOtherStepLabel('');
                }}
                customValue={otherStepLabel}
                onCustomValueChange={setOtherStepLabel}
                label="Autre vérification ou étape (+ Préciser)"
                description="Cochez pour ajouter une étape ou remarque spécifique à cette opération."
                placeholder="Ex. Contrôle pièce d'identité client, double signature..."
              />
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
                  <option value="achat_virtuel">Achat virtuel</option>
                  <option value="vente_virtuelle">Vente virtuelle</option>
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
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            if (exportingPdf) return;
                            setExportingPdf(op.id);
                            try {
                              const { filename } = await exportSingleOperationPdf(op, {
                                user: currentUser,
                              });
                              setFeedback({
                                type: 'success',
                                text: `Fiche PDF téléchargée : ${filename}`,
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
                          disabled={exportingPdf !== null}
                          title={`Télécharger la fiche PDF ${op.operationNumber}`}
                          className="inline-flex min-h-[42px] sm:min-h-0 items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-2 sm:py-1 text-xs sm:text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                        >
                          <FileDown className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                          {exportingPdf === op.id ? '...' : 'PDF'}
                        </button>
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
                <SelectWithOther
                  label="Type de mission"
                  value={missionType}
                  onChange={(val) => setMissionType(val as OperationType)}
                  options={MISSION_TYPES.filter((t) => t.value !== 'autre')}
                  mode="enum"
                  customActive={missionTypeCustomActive}
                  onCustomActiveChange={(active) => {
                    setMissionTypeCustomActive(active);
                    if (active) setMissionType('autre');
                  }}
                  customValue={missionTypeCustom}
                  onCustomValueChange={setMissionTypeCustom}
                  otherButtonLabel="Autre (+)"
                  otherPlaceholder="Précisez un autre type de mission (ex: Audit caisse, convoyage)..."
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Titre de la mission *
                </label>
                <input
                  type="text"
                  value={missionTitle}
                  onChange={(e) => setMissionTitle(e.target.value)}
                  placeholder="Ex. Contrôle coffre ou dépôt banque"
                  className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <SelectWithOther
                  label="Priorité d'exécution"
                  value={missionPriority}
                  onChange={(val) => setMissionPriority(val as OperationPriority)}
                  options={PRIORITIES}
                  mode="enum"
                  customActive={missionPriorityCustomActive}
                  onCustomActiveChange={setMissionPriorityCustomActive}
                  customValue={missionPriorityCustom}
                  onCustomValueChange={setMissionPriorityCustom}
                  otherButtonLabel="+"
                  otherPlaceholder="Précisez l'échéance ou priorité (ex: Avant 16h30)..."
                />
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Montant associé (optionnel)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      value={missionAmount}
                      onChange={(e) => setMissionAmount(e.target.value)}
                      placeholder="0"
                      className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-xs tabular-nums text-slate-900 dark:text-white"
                    />
                    <select
                      value={missionCurrency}
                      onChange={(e) => setMissionCurrency(e.target.value as 'USD' | 'CDF')}
                      className="min-h-[42px] sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-bold text-slate-900 dark:text-white"
                    >
                      <option value="USD">USD</option>
                      <option value="CDF">CDF</option>
                    </select>
                  </div>
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Instructions détaillées *
                </label>
                <textarea
                  rows={2}
                  value={missionDesc}
                  onChange={(e) => setMissionDesc(e.target.value)}
                  placeholder="Expliquez clairement la tâche à accomplir..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <p className="text-[11px] font-bold uppercase text-slate-500">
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
              <CheckboxOtherOption
                checked={otherAgentEnabled}
                onToggle={(checked) => {
                  setOtherAgentEnabled(checked);
                  if (!checked) setOtherAgentName('');
                }}
                customValue={otherAgentName}
                onCustomValueChange={setOtherAgentName}
                label="Autre intervenant / prestataire externe (+)"
                description="Si l'intervenant n'est pas dans la liste des agents de l'agence, activez cette case."
                placeholder="Nom et rôle de l'intervenant externe..."
              />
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
