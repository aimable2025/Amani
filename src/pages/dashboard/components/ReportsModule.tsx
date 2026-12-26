import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Coins,
  Download,
  FileCheck,
  FileEdit,
  FileSpreadsheet,
  FileText,
  Filter,
  Layers,
  Paperclip,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  Users,
  X,
  ArrowLeftRight,
  Briefcase,
  Calculator,
  CheckSquare,
  MapPin,
} from 'lucide-react';
import ActorBadge from '../../../components/common/ActorBadge';
import OfficialLogo from '../../../components/common/OfficialLogo';
import {
  CheckboxOtherOption,
  RadioGroupWithOther,
  SelectWithOther,
} from '../../../components/common/FormChoiceControls';
import { appendCustomPrecision } from '../../../utils/customFormChoices';
import { useAuth } from '../../../contexts/AuthContext';
import { db, type LocalReport, type Billetage } from '../../../lib/db';
import { getAgencies, type Agency } from '../../../services/AgencyService';
import {
  approveOrProcessReport,
  auditPdfExport,
  canPerformReportAction,
  computeReportMetrics,
  consolidateAgencyReports,
  deleteDraftReport,
  exportReportsToExcel,
  getAgentPersonalMetrics,
  getAuthorizedReports,
  resolvePeriodBounds,
  returnReportForCorrection,
  saveAdaptiveReport,
} from '../../../services/ReportService';
import {
  buildAccountingStatementReport,
  exportAccountingStatement,
  type AccountingStatementReport,
} from '../../../services/AccountingStatementsService';
import { triggerSyncNow } from '../../../services/SyncWorker';
import { exportOfficialReportPdf } from '../../../services/PdfExportService';
import { verifyBiometricIdentity } from '../../../services/BiometricAuthService';
import { getAgencyUsers, type AgencyUser } from '../../../services/AgencyUserService';
import ReportAdaptiveCategoryForm, {
  ReportAdaptiveCategoryView,
} from './ReportAdaptiveCategoryForm';
import type {
  ActivityStatus,
  DifficultySeverity,
  ReportActivityItem,
  ReportDecisionItem,
  ReportDifficultyItem,
  ReportIncidentItem,
  ReportPriority,
  ReportQuantitativeItem,
  ReportRecommendationItem,
  ReportResultItem,
  ReportStatus,
  ReportType,
  AgentCategorySpecificData,
  AgentReportCategory,
} from '../../../types/report';
import {
  FUNCTION_DISPLAY_LABELS,
  REPORT_STATUS_LABELS,
  REPORT_TYPE_LABELS,
} from '../../../types/report';
import type { UserFunction } from '../../../types/auth';
import {
  CATEGORY_TO_PROFILE,
  getDefaultCategoryData,
  getReportFormConfig,
  getSectionsVisibilitySummary,
  getVisibleMetricCards,
  isSectionVisible,
  mapFunctionToReportCategory,
  REPORT_FORM_CONFIGURATIONS,
  resolveReportConfigForUser,
  validateFullReportSubmission,
  type ReportFormConfiguration,
  type ReportUserProfile,
} from '../../../services/ReportConfigService';

interface ReportsModuleProps {
  onClose?: () => void;
  onOpenBilletage?: () => void;
}

type TabKey = 'all' | 'drafts' | 'submitted' | 'returned' | 'processed' | 'tracking' | 'consolidation' | 'accounting';

const REPORT_ACCORDION_KEYS = [
  'general',
  'summary',
  'metrics',
  'category',
  'activities',
  'results',
  'difficulties',
  'recom',
  'billetage',
  'certification',
] as const;

type ReportAccordionKey = (typeof REPORT_ACCORDION_KEYS)[number];

function getInitialCollapsedSections(): Record<string, boolean> {
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  return {
    general: false,
    summary: false,
    metrics: isMobile,
    category: isMobile,
    activities: isMobile,
    results: isMobile,
    difficulties: true,
    recom: true,
    billetage: isMobile,
    certification: false,
  };
}

interface AccordionSectionProps {
  id: string;
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  badge?: string;
  badgeTone?: 'neutral' | 'emerald' | 'amber' | 'blue' | 'rose';
  isOpen: boolean;
  onToggle: () => void;
  headerAction?: React.ReactNode;
  tone?: 'default' | 'emerald';
  children: React.ReactNode;
}

const ACCORDION_BADGE_CLASSES: Record<NonNullable<AccordionSectionProps['badgeTone']>, string> = {
  neutral: 'bg-slate-200/70 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  emerald: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300',
  amber: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300',
  rose: 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300',
};

function ReportAccordionSection({
  id,
  title,
  subtitle,
  icon,
  badge,
  badgeTone = 'neutral',
  isOpen,
  onToggle,
  headerAction,
  tone = 'default',
  children,
}: AccordionSectionProps) {
  const panelId = `report-accordion-panel-${id}`;
  const containerClasses =
    tone === 'emerald'
      ? 'rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/35 overflow-hidden transition-colors'
      : 'rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 overflow-hidden transition-colors';

  return (
    <section id={`report-section-${id}`} className={`${containerClasses} scroll-mt-4`}>
      <div className="flex items-center gap-2 pr-2 sm:pr-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isOpen}
          aria-controls={panelId}
          className="flex min-h-[50px] flex-1 items-center justify-between gap-2.5 px-3.5 py-2.5 sm:px-4 text-left transition hover:bg-slate-100/70 dark:hover:bg-slate-900/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 min-w-0"
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xs">
              {icon}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug">
                  {title}
                </span>
                {badge && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums leading-none ${ACCORDION_BADGE_CLASSES[badgeTone]}`}
                  >
                    {badge}
                  </span>
                )}
              </div>
              {subtitle && !isOpen && (
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ${
              isOpen ? 'rotate-180 text-slate-700 dark:text-slate-200' : ''
            }`}
          />
        </button>
        {headerAction && <div className="shrink-0">{headerAction}</div>}
      </div>

      <div
        id={panelId}
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
          isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="overflow-hidden">
          <div
            className={`border-t px-3.5 py-3.5 sm:px-4 sm:py-4 ${
              tone === 'emerald'
                ? 'border-emerald-200/80 dark:border-emerald-900/50'
                : 'border-slate-200/80 dark:border-slate-800'
            }`}
          >
            {children}
          </div>
        </div>
      </div>
    </section>
  );
}

export default function ReportsModule({ onClose, onOpenBilletage }: ReportsModuleProps) {
  const { user } = useAuth();
  const isGlobalRole =
    user?.role === 'administrateur_systeme' || user?.role === 'directeur_general';
  const isAgencyAdmin = user?.role === 'administrateur_agence';
  const isAgent = user?.role === 'agent';
  const canViewAccounting =
    isGlobalRole ||
    isAgencyAdmin ||
    user?.function === 'comptable' ||
    (user?.functions || []).includes('comptable');

  const [activeTab, setActiveTab] = useState<TabKey>('all');
  const [reports, setReports] = useState<LocalReport[]>([]);
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [billetages, setBilletages] = useState<Billetage[]>([]);
  const [agencyUsers, setAgencyUsers] = useState<AgencyUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [accountingPeriod, setAccountingPeriod] = useState<'aujourd_hui' | '7_jours' | '30_jours'>('30_jours');
  const [accountingStatement, setAccountingStatement] = useState<AccountingStatementReport | null>(null);
  const [loadingAccounting, setLoadingAccounting] = useState(false);

  // Filtres
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [syncFilter, setSyncFilter] = useState<'all' | 'pending' | 'synced'>('all');
  const [agencyFilter, setAgencyFilter] = useState<string>(
    isGlobalRole ? 'all' : user?.agencyId || 'all'
  );

  // Éditeur / Générateur
  const [showEditor, setShowEditor] = useState(false);
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [showPreviewModal, setShowPreviewModal] = useState(false);

  // Formulaire d'édition adaptatif
  const [formMode, setFormMode] = useState<'guide' | 'personnalise'>('guide');
  const [formType, setFormType] = useState<ReportType>('activite');
  const [formTitle, setFormTitle] = useState('');
  const [formPeriod, setFormPeriod] = useState<LocalReport['period']>('aujourd_hui');
  const [customStart, setCustomStart] = useState<string>(
    new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10)
  );
  const [customEnd, setCustomEnd] = useState<string>(
    new Date().toISOString().slice(0, 10)
  );
  const [formPriority, setFormPriority] = useState<ReportPriority>('normal');
  const [formExecutiveSummary, setFormExecutiveSummary] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [certifiedAccepted, setCertifiedAccepted] = useState(false);
  const [customTypeActive, setCustomTypeActive] = useState(false);
  const [customTypeText, setCustomTypeText] = useState('');
  const [customPeriodActive, setCustomPeriodActive] = useState(false);
  const [customPeriodText, setCustomPeriodText] = useState('');
  const [customPriorityActive, setCustomPriorityActive] = useState(false);
  const [customPriorityText, setCustomPriorityText] = useState('');
  const [customBilletageActive, setCustomBilletageActive] = useState(false);
  const [customBilletageText, setCustomBilletageText] = useState('');
  const [customCertReserveActive, setCustomCertReserveActive] = useState(false);
  const [customCertReserveText, setCustomCertReserveText] = useState('');

  // Configuration centralisée du formulaire par profil utilisateur
  const [selectedProfile, setSelectedProfile] = useState<ReportUserProfile | null>(null);
  const currentFormConfig: ReportFormConfiguration = useMemo(() => {
    if (selectedProfile) {
      return getReportFormConfig(selectedProfile);
    }
    return resolveReportConfigForUser(user);
  }, [selectedProfile, user]);

  const sectionsVisibility = useMemo(
    () => getSectionsVisibilitySummary(currentFormConfig, formMode),
    [currentFormConfig, formMode]
  );

  const visibleMetricCards = useMemo(
    () => getVisibleMetricCards(currentFormConfig, formMode),
    [currentFormConfig, formMode]
  );

  // Catégorie métier adaptative et données spécifiques
  const [activeCategory, setActiveCategory] = useState<AgentReportCategory>('autre');
  const [categoryData, setCategoryData] = useState<AgentCategorySpecificData>({});
  const [categoryFieldErrors, setCategoryFieldErrors] = useState<Record<string, string>>({});

  // Services multiples pour agents polyvalents
  const [selectedServices, setSelectedServices] = useState<string[]>([]);

  // Sections interactives
  const [activities, setActivities] = useState<ReportActivityItem[]>([]);
  const [results, setResults] = useState<ReportResultItem[]>([]);
  const [quantitativeData, setQuantitativeData] = useState<ReportQuantitativeItem[]>([]);
  const [difficulties, setDifficulties] = useState<ReportDifficultyItem[]>([]);
  const [incidents, setIncidents] = useState<ReportIncidentItem[]>([]);
  const [recommendations, setRecommendations] = useState<ReportRecommendationItem[]>([]);
  const [decisionsNeeded, setDecisionsNeeded] = useState<ReportDecisionItem[]>([]);

  // Billetage lié
  const [linkedBilletageId, setLinkedBilletageId] = useState<string>('');

  // Sections repliables (accordéon responsive mobile-first)
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>(
    getInitialCollapsedSections
  );

  // Métriques opérationnelles réelles calculées
  const [personalMetrics, setPersonalMetrics] = useState<{
    operationsCompleted: number;
    operationsTotal: number;
    amountUSD: number;
    amountCDF: number;
    billetageTotalUSD: number;
    billetageTotalCDF: number;
    discrepancyUSD: number;
    discrepancyCDF: number;
  } | null>(null);

  // Consultation détaillée d'un rapport
  const [selectedReport, setSelectedReport] = useState<LocalReport | null>(null);

  // Modal de retour pour correction
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [returnTargetReport, setReturnTargetReport] = useState<LocalReport | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnPoints, setReturnPoints] = useState<string[]>(['']);
  const [returnNotes, setReturnNotes] = useState('');
  const [isReturning, setIsReturning] = useState(false);

  // Modal de consolidation d'agence
  const [showConsolidateModal, setShowConsolidateModal] = useState(false);
  const [consolidationTitle, setConsolidationTitle] = useState('');
  const [consolidationPeriod, setConsolidationPeriod] = useState<'aujourd_hui' | '7_jours' | '30_jours'>('aujourd_hui');
  const [customConsolidationPeriodActive, setCustomConsolidationPeriodActive] = useState(false);
  const [customConsolidationPeriodText, setCustomConsolidationPeriodText] = useState('');
  const [isConsolidating, setIsConsolidating] = useState(false);

  const toggleSection = (key: ReportAccordionKey) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const setAllSectionsExpanded = (expanded: boolean) => {
    const next: Record<string, boolean> = {};
    for (const key of REPORT_ACCORDION_KEYS) {
      next[key] = !expanded;
    }
    setCollapsedSections(next);
  };

  const openAndScrollToSection = (key: ReportAccordionKey) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: false }));
    setTimeout(() => {
      const el = document.getElementById(`report-section-${key}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const loadData = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [repList, agList, bilList] = await Promise.all([
        getAuthorizedReports(user),
        getAgencies(),
        db.billetages.toArray(),
      ]);
      setReports(repList);
      setAgencies(agList);
      setBilletages(
        bilList.filter((b) => (user.agencyId ? b.agencyId === user.agencyId : true))
      );

      if (user.agencyId) {
        try {
          const uList = await getAgencyUsers(user.agencyId);
          setAgencyUsers(uList.filter((u) => u.role === 'agent'));
        } catch {
          // ignore
        }
      }

      if (selectedReport) {
        const fresh = repList.find((r) => r.id === selectedReport.id);
        if (fresh) setSelectedReport(fresh);
      }
    } catch (err) {
      console.warn('[Ets AMANI] Erreur chargement rapports :', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [user?.uid, user?.agencyId]);

  const loadAccounting = async () => {
    if (!user || !canViewAccounting) return;
    setLoadingAccounting(true);
    try {
      const bounds = resolvePeriodBounds(accountingPeriod);
      const res = await buildAccountingStatementReport({
        startDate: bounds.startDate,
        endDate: bounds.endDate,
        agencyId: isGlobalRole ? agencyFilter : user.agencyId,
        user,
      });
      setAccountingStatement(res);
    } catch (err) {
      console.warn('[Ets AMANI] Chargement états comptables :', err);
    } finally {
      setLoadingAccounting(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'accounting') {
      void loadAccounting();
    }
  }, [activeTab, accountingPeriod, agencyFilter, user?.uid]);

  // Recalcul des métriques réelles lors de la sélection de période
  const refreshMetrics = async () => {
    if (!user) return;
    const bounds = resolvePeriodBounds(
      formPeriod,
      customStart ? new Date(customStart).getTime() : undefined,
      customEnd ? new Date(customEnd + 'T23:59:59').getTime() : undefined
    );
    if (isAgent) {
      const pMet = await getAgentPersonalMetrics(user, bounds.startDate, bounds.endDate);
      setPersonalMetrics({
        operationsCompleted: pMet.operationsCompleted,
        operationsTotal: pMet.operationsCount,
        amountUSD: pMet.amountUSD,
        amountCDF: pMet.amountCDF,
        billetageTotalUSD: pMet.billetageTotalUSD,
        billetageTotalCDF: pMet.billetageTotalCDF,
        discrepancyUSD: pMet.discrepancyUSD,
        discrepancyCDF: pMet.discrepancyCDF,
      });
    } else {
      const gMet = await computeReportMetrics(
        isGlobalRole ? null : user.agencyId || null,
        bounds.startDate,
        bounds.endDate
      );
      setPersonalMetrics({
        operationsCompleted: gMet.operationsCompleted,
        operationsTotal: gMet.operationsTotal,
        amountUSD: gMet.operationsAmountUSD,
        amountCDF: gMet.operationsAmountCDF,
        billetageTotalUSD: gMet.totalBilletageUSD,
        billetageTotalCDF: gMet.totalBilletageCDF,
        discrepancyUSD: gMet.totalDiscrepancyUSD,
        discrepancyCDF: gMet.totalDiscrepancyCDF,
      });
    }
  };

  useEffect(() => {
    if (showEditor) {
      void refreshMetrics();
    }
  }, [showEditor, formPeriod, customStart, customEnd]);

  // Initialisation d'un nouveau rapport avec configuration centralisée par profil
  const handleSelectProfile = (newProfile: ReportUserProfile) => {
    setSelectedProfile(newProfile);
    const cfg = getReportFormConfig(newProfile);
    setActiveCategory(cfg.defaultCategory);
    setFormType(cfg.defaultReportType);
    setFormPriority(cfg.defaultPriority);

    if (cfg.sections.activities.defaultTemplates.length > 0) {
      setActivities(
        cfg.sections.activities.defaultTemplates.map((t, idx) => ({
          id: `act-${Date.now()}-${idx + 1}`,
          title: t.title,
          description: t.description,
          responsibleName: user?.displayName || 'Agent',
          date: new Date().toISOString().slice(0, 10),
          location: user?.agencyId || 'Agence',
          status: 'realisee',
          result: t.result,
        }))
      );
    } else {
      setActivities([]);
    }

    if (cfg.sections.results.defaultIndicators.length > 0) {
      setQuantitativeData(
        cfg.sections.results.defaultIndicators.map((i, idx) => ({
          id: `q-${Date.now()}-${idx + 1}`,
          indicator: i.indicator,
          planned: i.planned,
          achieved: 0,
          variance: -i.planned,
          unit: i.unit,
        }))
      );
    } else {
      setQuantitativeData([]);
    }
  };

  const handleOpenNewReport = () => {
    const initialConfig = resolveReportConfigForUser(user);
    setSelectedProfile(initialConfig.profile);
    setEditingReportId(null);
    setFormMode('guide');
    setFormType(initialConfig.defaultReportType);
    setFormTitle(
      `Rapport ${initialConfig.shortLabel} — ${new Date().toLocaleDateString('fr-FR')}`
    );
    setFormPeriod('aujourd_hui');
    setFormPriority(initialConfig.defaultPriority);
    setFormExecutiveSummary('');
    setFormNotes('');
    setCertifiedAccepted(false);
    setLinkedBilletageId('');
    setCategoryFieldErrors({});
    setCustomTypeActive(false);
    setCustomTypeText('');
    setCustomPeriodActive(false);
    setCustomPeriodText('');
    setCustomPriorityActive(false);
    setCustomPriorityText('');
    setCustomBilletageActive(false);
    setCustomBilletageText('');
    setCustomCertReserveActive(false);
    setCustomCertReserveText('');

    const now = Date.now();
    const activeAssignments = (user?.serviceAssignments || [])
      .filter((a) => a.active && a.status === 'approved' && (!a.endAt || a.endAt > now))
      .map((a) => a.service);
    const userMergedFunctions = Array.from(
      new Set([
        ...(user?.function ? [user.function] : []),
        ...(user?.functions || []),
        ...activeAssignments,
      ])
    );

    setSelectedServices(userMergedFunctions);
    setActiveCategory(initialConfig.defaultCategory);

    const mappedCategories = Array.from(
      new Set(userMergedFunctions.map((fn) => mapFunctionToReportCategory(fn)))
    );

    setCategoryData({
      accountingPeriodName: new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }),
      filesProcessedCount: 0,
      operationsBookedCount: personalMetrics?.operationsCompleted || 0,
      reconciliationsDoneCount: personalMetrics?.operationsCompleted || 0,
      discrepanciesCount: (personalMetrics?.discrepancyUSD !== 0 || personalMetrics?.discrepancyCDF !== 0) ? 1 : 0,
      missingReceiptsCount: 0,
      accountingCorrectiveActions: '',
      accountingObservations: '',

      cashRegisterIdentifier: `Caisse-${user?.displayName?.split(' ')[0] || '1'}`,
      cashOperationsCount: personalMetrics?.operationsCompleted || 0,
      authorizedReceiptsUSD: personalMetrics?.amountUSD || 0,
      authorizedReceiptsCDF: personalMetrics?.amountCDF || 0,
      authorizedDisbursementsUSD: 0,
      authorizedDisbursementsCDF: 0,
      cashDiscrepancyReason: '',
      cashIncidentsNotes: '',

      tellerOperationsCount: personalMetrics?.operationsCompleted || 0,
      clientsServedCount: personalMetrics?.operationsCompleted || 0,
      pendingTransactionsCount: Math.max(0, (personalMetrics?.operationsTotal || 0) - (personalMetrics?.operationsCompleted || 0)),
      cancelledOrRejectedCount: 0,
      tellerAnomaliesNotes: '',
      technicalDifficultiesNotes: '',

      virtualOperationsCount: personalMetrics?.operationsCompleted || 0,
      requestsReceivedCount: personalMetrics?.operationsTotal || 0,
      requestsResolvedCount: personalMetrics?.operationsCompleted || 0,
      pendingVirtualFilesCount: 0,
      technicalIncidentsCount: 0,
      connectionIssuesCount: 0,
      virtualActionsTaken: '',

      exchangeCurrencies: ['USD', 'CDF'],
      exchangeOperationsCount: 0,
      exchangeVolumeUSD: 0,
      exchangeVolumeCDF: 0,
      exchangeAnomaliesNotes: '',
      pendingExchangeOpsCount: 0,

      assignedMissionTitle: '',
      missionObjective: '',
      interventionLocation: user?.agencyId || 'Secteur Local',
      fieldActivitiesCompleted: '',
      fieldResultsObtained: '',
      fieldRecommendations: '',
      fieldProofDocumentName: '',

      activeSelectedCategories:
        mappedCategories.length > 0 ? mappedCategories : ['guichetier', 'caisse'],
    });

    // Initialiser les activités et indicateurs selon la configuration centralisée
    if (initialConfig.sections.activities.defaultTemplates.length > 0) {
      setActivities(
        initialConfig.sections.activities.defaultTemplates.map((t, idx) => ({
          id: `act-${Date.now()}-${idx + 1}`,
          title: t.title,
          description: t.description,
          responsibleName: user?.displayName || 'Agent',
          date: new Date().toISOString().slice(0, 10),
          location: user?.agencyId || 'Agence',
          status: 'realisee',
          result: t.result,
        }))
      );
    } else {
      setActivities([]);
    }

    if (initialConfig.sections.results.defaultIndicators.length > 0) {
      setQuantitativeData(
        initialConfig.sections.results.defaultIndicators.map((i, idx) => ({
          id: `q-${Date.now()}-${idx + 1}`,
          indicator: i.indicator,
          planned: i.planned,
          achieved: 0,
          variance: -i.planned,
          unit: i.unit,
        }))
      );
    } else {
      setQuantitativeData([]);
    }

    setResults([]);
    setDifficulties([]);
    setIncidents([]);
    setRecommendations([]);
    setDecisionsNeeded([]);
    setCollapsedSections(getInitialCollapsedSections());
    setShowEditor(true);
    setSelectedReport(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Éditer un brouillon ou rapport retourné
  const handleEditReport = (rep: LocalReport) => {
    setEditingReportId(rep.id);
    setFormMode(rep.mode || 'guide');
    setFormType(rep.type);
    setFormTitle(rep.title);
    setFormPeriod(rep.period);
    setFormPriority(rep.priority || 'normal');
    setFormExecutiveSummary(rep.executiveSummary || rep.summary || '');
    setFormNotes(rep.notes || '');
    setCertifiedAccepted(rep.certifiedByAuthor || false);
    setLinkedBilletageId(rep.linkedBilletageId || '');
    setSelectedServices(rep.selectedServices || []);
    setActivities(rep.activities || []);
    setResults(rep.results || []);
    setQuantitativeData(rep.quantitativeData || []);
    setDifficulties(rep.difficulties || []);
    setIncidents(rep.incidents || []);
    setRecommendations(rep.recommendations || []);
    setDecisionsNeeded(rep.decisionsNeeded || []);

    if (rep.categoryData) {
      setCategoryData(rep.categoryData);
      if (rep.categoryData.activeSelectedCategories && rep.categoryData.activeSelectedCategories.length > 1) {
        setActiveCategory('polyvalent');
        setSelectedProfile('agent_polyvalent');
      } else {
        const cat = (rep.categoryData.activeSelectedCategories?.[0] || mapFunctionToReportCategory(rep.authorFunction)) as AgentReportCategory;
        setActiveCategory(cat);
        setSelectedProfile(CATEGORY_TO_PROFILE[cat] || getReportFormConfig(rep.authorFunction, rep.createdByRole).profile);
      }
    } else {
      const resolvedCfg = getReportFormConfig(rep.authorFunction, rep.createdByRole);
      setSelectedProfile(resolvedCfg.profile);
      setActiveCategory(resolvedCfg.defaultCategory);
      setCategoryData({});
    }

    setCategoryFieldErrors({});
    setCollapsedSections(getInitialCollapsedSections());
    setShowEditor(true);
    setSelectedReport(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Sauvegarde (Brouillon ou Soumission)
  const handleSaveReport = async (isSubmitting: boolean) => {
    if (!user) return;
    setErrorMsg(null);
    setIsSaving(true);

    if (isSubmitting) {
      const validation = validateFullReportSubmission({
        category: activeCategory,
        data: categoryData,
        formMode,
        config: currentFormConfig,
        title: formTitle,
        executiveSummary: formExecutiveSummary,
        activitiesCount: activities.length,
        linkedBilletageId,
        certifiedAccepted,
      });
      if (!validation.valid) {
        setCategoryFieldErrors(validation.fieldErrors);
        setErrorMsg(validation.error || 'Veuillez compléter les champs requis du rapport.');
        const hasCategoryFieldError = Object.keys(validation.fieldErrors).length > 0;
        // Déplie les sections potentiellement incomplètes pour rendre l'erreur immédiatement visible
        setCollapsedSections((prev) => ({
          ...prev,
          general: false,
          summary: false,
          category: hasCategoryFieldError ? false : prev.category,
          activities: activities.length === 0 ? false : prev.activities,
          billetage: !linkedBilletageId ? false : prev.billetage,
          certification: !certifiedAccepted ? false : prev.certification,
        }));
        setIsSaving(false);
        return;
      }
      setCategoryFieldErrors({});
    }

    try {
      // Couche de vérification biométrique anti-usurpation lors de la soumission officielle
      if (isSubmitting) {
        await verifyBiometricIdentity({
          user,
          actionTitle: 'Soumission Officielle de Rapport',
          actionDescription: `Signature électronique de l'agent pour le rapport « ${formTitle.trim()} »`,
        });
      }

      const selectedBilletage = billetages.find((b) => b.id === linkedBilletageId);
      const bounds = resolvePeriodBounds(
        formPeriod,
        customStart ? new Date(customStart).getTime() : undefined,
        customEnd ? new Date(customEnd + 'T23:59:59').getTime() : undefined
      );

      let finalNotes = formNotes.trim();
      if (customTypeActive && customTypeText.trim()) {
        finalNotes = appendCustomPrecision(finalNotes, 'Type de rapport personnalisé', customTypeText);
      }
      if (customPeriodActive && customPeriodText.trim()) {
        finalNotes = appendCustomPrecision(finalNotes, 'Période personnalisée', customPeriodText);
      }
      if (customPriorityActive && customPriorityText.trim()) {
        finalNotes = appendCustomPrecision(finalNotes, 'Priorité personnalisée', customPriorityText);
      }
      if (customBilletageActive && customBilletageText.trim()) {
        finalNotes = appendCustomPrecision(finalNotes, 'Référence billetage / caisse', customBilletageText);
      }
      if (customCertReserveActive && customCertReserveText.trim()) {
        finalNotes = appendCustomPrecision(finalNotes, 'Réserve / Attestation complémentaire', customCertReserveText);
      }

      const saved = await saveAdaptiveReport(
        {
          id: editingReportId || undefined,
          title: formTitle.trim(),
          type: customTypeActive ? 'autre' : formType,
          period: formPeriod,
          startDate: bounds.startDate,
          endDate: bounds.endDate,
          agencyId: user.agencyId || null,
          priority: formPriority,
          mode: formMode,
          authorFunction: user.function || user.role,
          authorService: user.function || 'Opérations',
          selectedServices,
          executiveSummary: formExecutiveSummary.trim(),
          notes: finalNotes,
          categoryData: {
            ...categoryData,
            activeSelectedCategories: activeCategory === 'polyvalent'
              ? (categoryData.activeSelectedCategories && categoryData.activeSelectedCategories.length > 0
                  ? categoryData.activeSelectedCategories
                  : ['guichetier', 'caisse'])
              : [activeCategory],
          },
          activities,
          results,
          quantitativeData,
          difficulties,
          incidents,
          recommendations,
          decisionsNeeded,
          linkedBilletageId: linkedBilletageId || null,
          linkedBilletageRef:
            selectedBilletage?.reference ||
            (customBilletageActive && customBilletageText.trim() ? customBilletageText.trim() : null),
          linkedBilletageAmount: selectedBilletage?.calculatedTotal,
          linkedBilletageCurrency: selectedBilletage?.currency,
        },
        user,
        isSubmitting
      );

      setLastSavedTime(new Date().toLocaleTimeString('fr-FR'));

      if (isSubmitting) {
        setFeedback(`Rapport ${saved.reference} soumis avec succès pour examen hiérarchique.`);
        setShowEditor(false);
        setSelectedReport(saved);
        setTimeout(() => setFeedback(null), 4500);
      } else {
        setEditingReportId(saved.id);
        setFeedback(`Brouillon ${saved.reference} sauvegardé localement en Offline-First.`);
        setTimeout(() => setFeedback(null), 3000);
      }

      await loadData();
      void triggerSyncNow();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de l\'enregistrement du rapport.');
    } finally {
      setIsSaving(false);
    }
  };

  // Traitement / Approbation
  const handleApprove = async (rep: LocalReport) => {
    if (!user) return;
    try {
      await verifyBiometricIdentity({
        user,
        actionTitle: 'Validation & Approbation Rapport',
        actionDescription: `Validation hiérarchique et certification du rapport ${rep.reference}`,
      });
      await approveOrProcessReport(rep.id, user);
      setFeedback(`Rapport ${rep.reference} validé et certifié avec succès.`);
      setTimeout(() => setFeedback(null), 3500);
      await loadData();
      void triggerSyncNow();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la validation.');
    }
  };

  // Ouverture du modal de retour pour correction
  const handleOpenReturnModal = (rep: LocalReport) => {
    setReturnTargetReport(rep);
    setReturnReason('');
    setReturnPoints(['']);
    setReturnNotes('');
    setShowReturnModal(true);
  };

  const handleConfirmReturn = async () => {
    if (!user || !returnTargetReport) return;
    if (!returnReason.trim()) {
      setErrorMsg('Veuillez indiquer le motif du retour pour correction.');
      return;
    }
    setIsReturning(true);
    try {
      await returnReportForCorrection(
        returnTargetReport.id,
        returnReason,
        returnPoints,
        returnNotes,
        user
      );
      setFeedback(`Rapport ${returnTargetReport.reference} retourné à l'agent avec instructions.`);
      setShowReturnModal(false);
      setReturnTargetReport(null);
      setTimeout(() => setFeedback(null), 4000);
      await loadData();
      void triggerSyncNow();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Impossible de retourner le rapport.');
    } finally {
      setIsReturning(false);
    }
  };

  // Suppression d'un brouillon
  const handleDeleteDraft = async (rep: LocalReport) => {
    if (!user) return;
    if (!confirm(`Supprimer définitivement le brouillon « ${rep.title} » ?`)) return;
    try {
      await deleteDraftReport(rep.id, user);
      setFeedback(`Brouillon ${rep.reference} supprimé.`);
      if (selectedReport?.id === rep.id) setSelectedReport(null);
      if (editingReportId === rep.id) setShowEditor(false);
      setTimeout(() => setFeedback(null), 3000);
      await loadData();
      void triggerSyncNow();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    }
  };

  // Consolidation d'agence
  const handleConsolidateAgency = async () => {
    if (!user || !user.agencyId) return;
    setIsConsolidating(true);
    try {
      const bounds = resolvePeriodBounds(consolidationPeriod);
      const finalTitle =
        customConsolidationPeriodActive && customConsolidationPeriodText.trim()
          ? `${consolidationTitle.trim()} (${customConsolidationPeriodText.trim()})`
          : consolidationTitle;
      const res = await consolidateAgencyReports(
        user.agencyId,
        bounds.startDate,
        bounds.endDate,
        finalTitle,
        user
      );
      setFeedback(`Synthèse consolidée ${res.reference} créée avec succès.`);
      setShowConsolidateModal(false);
      setCustomConsolidationPeriodActive(false);
      setCustomConsolidationPeriodText('');
      setSelectedReport(res);
      setTimeout(() => setFeedback(null), 4000);
      await loadData();
      void triggerSyncNow();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur de consolidation.');
    } finally {
      setIsConsolidating(false);
    }
  };

  // Filtrage des rapports selon l'onglet et les critères
  const filteredReports = useMemo(() => {
    return reports.filter((r) => {
      // Filtrage par onglet métier
      if (activeTab === 'drafts' && r.status !== 'brouillon') return false;
      if (activeTab === 'submitted' && r.status !== 'soumis' && r.status !== 'recu' && r.status !== 'en_examen') return false;
      if (activeTab === 'returned' && r.status !== 'retourne') return false;
      if (activeTab === 'processed' && r.status !== 'traite' && r.status !== 'valide') return false;
      if (activeTab === 'consolidation' && (!r.consolidatedSourceReportIds || r.consolidatedSourceReportIds.length === 0)) return false;

      // Filtres sélectifs
      if (typeFilter !== 'all' && r.type !== typeFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (syncFilter === 'pending' && r.syncStatus !== 'pending') return false;
      if (syncFilter === 'synced' && r.syncStatus !== 'synced') return false;

      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        r.reference.toLowerCase().includes(q) ||
        r.title.toLowerCase().includes(q) ||
        r.agencyName.toLowerCase().includes(q) ||
        r.createdByName.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q)
      );
    });
  }, [reports, activeTab, typeFilter, statusFilter, syncFilter, search]);

  const draftCount = reports.filter((r) => r.status === 'brouillon').length;
  const returnedCount = reports.filter((r) => r.status === 'retourne').length;
  const submittedCount = reports.filter((r) => r.status === 'soumis' || r.status === 'recu' || r.status === 'en_examen').length;
  const processedCount = reports.filter((r) => r.status === 'traite' || r.status === 'valide').length;

  return (
    <div className="space-y-6">
      {/* En-tête du Module Rapport conforme à Screenshot_20261104-113528_c561edf9.jpg */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold tracking-widest text-[#B45309] dark:text-amber-500 uppercase">
            CIRCUIT HIÉRARCHIQUE
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mt-1 tracking-tight">
            Rapports
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            L'agent rédige, l'agence vérifie, la direction consulte les rapports consolidés.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canPerformReportAction('reports.create', user) && (
            <button
              type="button"
              onClick={showEditor ? () => setShowEditor(false) : handleOpenNewReport}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] dark:bg-slate-100 px-4 py-2 text-xs font-bold text-white dark:text-slate-950 shadow-xs hover:bg-[#13233D] dark:hover:bg-white transition active:scale-95"
            >
              {showEditor ? <X size={14} /> : <Plus size={14} />}
              <span>{showEditor ? 'Fermer le formulaire' : 'Nouveau rapport'}</span>
            </button>
          )}

          {isAgencyAdmin && (
            <button
              type="button"
              onClick={() => {
                setConsolidationTitle(`Synthèse Agence ${user?.agencyId} — ${new Date().toLocaleDateString('fr-FR')}`);
                setShowConsolidateModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
            >
              <Layers size={14} className="text-blue-600 dark:text-blue-400" />
              <span className="hidden sm:inline">Synthèse</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => exportReportsToExcel(filteredReports, user!, `Onglet ${activeTab}`)}
            disabled={filteredReports.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition"
            title="Exporter au format Excel CSV"
          >
            <FileSpreadsheet size={14} className="text-emerald-600 dark:text-emerald-400" />
            <span className="hidden sm:inline">Export</span>
          </button>

          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition"
            title="Actualiser les données locales"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800"
              aria-label="Fermer"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

        {/* Notifications / Feedback */}
        {feedback && (
          <div className="mt-4 flex items-center justify-between rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-xs font-semibold text-emerald-900 dark:text-emerald-200 animate-in fade-in duration-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{feedback}</span>
            </div>
            <button type="button" onClick={() => setFeedback(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 flex items-center justify-between rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-xs font-semibold text-red-800 dark:text-red-200 animate-in fade-in duration-200">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button type="button" onClick={() => setErrorMsg(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Alerte si des rapports sont retournés pour correction */}
        {returnedCount > 0 && !showEditor && (
          <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-300 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 p-4 text-xs font-bold text-amber-900 dark:text-amber-200 animate-in fade-in duration-200">
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-200 dark:bg-amber-900/70 text-amber-800 dark:text-amber-200">
                <RotateCcw className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-black tabular-nums">
                  {returnedCount} rapport(s) retourné(s) pour correction
                </p>
                <p className="font-normal text-amber-700 dark:text-amber-300/90">
                  La Direction ou l'Administrateur a émis des demandes d'ajustement. Cliquez sur l'onglet pour corriger et resoumettre.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('returned')}
              className="rounded-lg bg-amber-900 dark:bg-amber-700 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-amber-800 dark:hover:bg-amber-600 shrink-0"
            >
              Voir les retours
            </button>
          </div>
        )}

        {/* Barre d'onglets de navigation métier */}
        <div className="mt-5 border-t border-slate-100 dark:border-slate-800 pt-4">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
            <button
              type="button"
              onClick={() => {
                setActiveTab('all');
                setShowEditor(false);
              }}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-bold transition shrink-0 ${
                activeTab === 'all' && !showEditor
                  ? 'bg-slate-950 dark:bg-white text-white dark:text-slate-950 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Tous les rapports</span>
              <span className="ml-1 rounded-md bg-slate-200/60 dark:bg-slate-700/70 px-1.5 py-0.5 text-[10px] tabular-nums">
                {reports.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('drafts');
                setShowEditor(false);
              }}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-bold transition shrink-0 ${
                activeTab === 'drafts' && !showEditor
                  ? 'bg-slate-950 dark:bg-white text-white dark:text-slate-950 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <FileEdit className="h-3.5 w-3.5 text-amber-500" />
              <span>Brouillons</span>
              {draftCount > 0 && (
                <span className="ml-1 rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-900 dark:text-amber-300 font-black tabular-nums">
                  {draftCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('submitted');
                setShowEditor(false);
              }}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-bold transition shrink-0 ${
                activeTab === 'submitted' && !showEditor
                  ? 'bg-slate-950 dark:bg-white text-white dark:text-slate-950 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Clock className="h-3.5 w-3.5 text-blue-500" />
              <span>Soumis / En examen</span>
              {submittedCount > 0 && (
                <span className="ml-1 rounded-md bg-blue-500/20 px-1.5 py-0.5 text-[10px] text-blue-900 dark:text-blue-300 font-black tabular-nums">
                  {submittedCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('returned');
                setShowEditor(false);
              }}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-bold transition shrink-0 ${
                activeTab === 'returned' && !showEditor
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5 text-amber-500" />
              <span>Retournés pour correction</span>
              {returnedCount > 0 && (
                <span className="ml-1 rounded-md bg-amber-200 dark:bg-amber-900/70 px-1.5 py-0.5 text-[10px] text-amber-900 dark:text-amber-200 font-black tabular-nums">
                  {returnedCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('processed');
                setShowEditor(false);
              }}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-bold transition shrink-0 ${
                activeTab === 'processed' && !showEditor
                  ? 'bg-slate-950 dark:bg-white text-white dark:text-slate-950 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <FileCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span>Traités & Validés</span>
              {processedCount > 0 && (
                <span className="ml-1 rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-900 dark:text-emerald-300 tabular-nums">
                  {processedCount}
                </span>
              )}
            </button>

            {(isAgencyAdmin || isGlobalRole) && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('tracking');
                  setShowEditor(false);
                }}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-bold transition shrink-0 ${
                  activeTab === 'tracking' && !showEditor
                    ? 'bg-purple-900 dark:bg-purple-700 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Users className="h-3.5 w-3.5 text-purple-400" />
                <span className="tabular-nums">Suivi des Agents ({agencyUsers.length})</span>
              </button>
            )}

            {(isAgencyAdmin || isGlobalRole) && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('consolidation');
                  setShowEditor(false);
                }}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-bold transition shrink-0 ${
                  activeTab === 'consolidation' && !showEditor
                    ? 'bg-blue-900 dark:bg-blue-700 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Layers className="h-3.5 w-3.5 text-blue-400" />
                <span>Synthèses Consolidées</span>
              </button>
            )}

            {canViewAccounting && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('accounting');
                  setShowEditor(false);
                }}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-bold transition shrink-0 ${
                  activeTab === 'accounting' && !showEditor
                    ? 'bg-emerald-800 dark:bg-emerald-700 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Calculator className="h-3.5 w-3.5 text-emerald-400" />
                <span>Comptabilité &amp; États</span>
              </button>
            )}
          </div>
        </div>

      {/* FORMULAIRE D'ÉDITION ADAPTATIF PROFESSIONNEL */}
      {showEditor && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-5 animate-in fade-in duration-200">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-emerald-100 dark:bg-emerald-950/60 px-2.5 py-1 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                  {editingReportId ? 'Modification de rapport' : 'Création de rapport professionnel'}
                </span>
                <span
                  className={`inline-flex items-center rounded-md px-2.5 py-1 text-xs font-bold border ${currentFormConfig.badge.bgColor} ${currentFormConfig.badge.textColor} ${currentFormConfig.badge.borderColor}`}
                >
                  {currentFormConfig.badge.text}
                </span>
                <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-semibold text-slate-500 dark:text-slate-400">Profil appliqué :</span>
                  <select
                    value={currentFormConfig.profile}
                    onChange={(e) => handleSelectProfile(e.target.value as ReportUserProfile)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-0.5 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-1 focus:ring-emerald-500"
                  >
                    {Object.values(REPORT_FORM_CONFIGURATIONS).map((cfg) => (
                      <option key={cfg.profile} value={cfg.profile}>
                        {cfg.label}
                      </option>
                    ))}
                  </select>
                </div>
                {lastSavedTime && (
                  <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    Dernière sauvegarde : {lastSavedTime}
                  </span>
                )}
              </div>
              <h3 className="mt-2 text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                Formulaire Adaptatif — {currentFormConfig.label}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {currentFormConfig.description}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                  {sectionsVisibility.visibleCount} / {sectionsVisibility.totalCount} sections actives ({formMode === 'guide' ? 'Mode Guidé' : 'Mode Personnalisé'})
                </span>
                {formMode === 'guide' && sectionsVisibility.hiddenLabels.length > 0 && (
                  <span>
                    Masquées pour ce profil : {sectionsVisibility.hiddenLabels.join(', ')}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 self-end sm:self-auto">
              <button
                type="button"
                onClick={() => setFormMode(formMode === 'guide' ? 'personnalise' : 'guide')}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                {formMode === 'guide' ? 'Mode Personnalisé' : 'Mode Guidé Standard'}
              </button>
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Fermer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Barre de navigation thématique & contrôle des accordéons */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-3 py-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:pb-0 scrollbar-none">
              {(
                [
                  { key: 'summary', label: 'Résumé', visible: isSectionVisible(currentFormConfig, 'summary', formMode) },
                  { key: 'activities', label: 'Activités', visible: isSectionVisible(currentFormConfig, 'activities', formMode) },
                  { key: 'results', label: 'Résultats', visible: isSectionVisible(currentFormConfig, 'results', formMode) },
                  { key: 'difficulties', label: 'Difficultés', visible: isSectionVisible(currentFormConfig, 'difficulties', formMode) },
                  { key: 'recom', label: 'Recommandations', visible: isSectionVisible(currentFormConfig, 'recom', formMode) },
                  { key: 'billetage', label: 'Caisse', visible: isSectionVisible(currentFormConfig, 'billetage', formMode) },
                ] as Array<{ key: ReportAccordionKey; label: string; visible: boolean }>
              )
                .filter((item) => item.visible)
                .map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => openAndScrollToSection(item.key)}
                    className={`whitespace-nowrap shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition min-h-[34px] ${
                      !collapsedSections[item.key]
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setAllSectionsExpanded(true)}
                className="flex-1 sm:flex-none rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition whitespace-nowrap"
              >
                Tout déplier
              </button>
              <button
                type="button"
                onClick={() => setAllSectionsExpanded(false)}
                className="flex-1 sm:flex-none rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition whitespace-nowrap"
              >
                Tout replier
              </button>
            </div>
          </div>

          {/* Groupe thématique 1 : Identification & Résumé */}
          <div className="space-y-3">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-1">
              Identification &amp; Résumé
            </p>

          {/* Section 1 : Informations Générales & Période */}
          {isSectionVisible(currentFormConfig, 'general', formMode) && (
            <ReportAccordionSection
              id="general"
              title={currentFormConfig.sections.general.title || '1. Informations Générales & Identification'}
              subtitle={formTitle.trim() ? `${formTitle.trim()} · ${formPeriod}` : 'Titre, type, période et priorité du rapport'}
              icon={<Calendar className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />}
              badge={formTitle.trim() ? 'Renseigné' : 'Requis'}
              badgeTone={formTitle.trim() ? 'emerald' : 'amber'}
              isOpen={!collapsedSections.general}
              onToggle={() => toggleSection('general')}
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Intitulé / Objet du rapport *
                  </label>
                  <input
                    type="text"
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder={currentFormConfig.titlePlaceholder}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <SelectWithOther
                    label="Type de rapport"
                    mode="enum"
                    value={formType}
                    options={[
                      ...currentFormConfig.allowedReportTypes.map((t) => ({
                        value: t.value,
                        label: t.label,
                      })),
                      ...(formMode === 'personnalise' || !currentFormConfig.sections.general.restrictReportTypesInGuide
                        ? Object.entries(REPORT_TYPE_LABELS)
                            .filter(([k]) => !currentFormConfig.allowedReportTypes.some((a) => a.value === k))
                            .map(([k, label]) => ({ value: k, label }))
                        : []),
                    ]}
                    onChange={(val) => {
                      const next = val as ReportType;
                      setFormType(next);
                      if (next === 'autre') {
                        setCustomTypeActive(true);
                      }
                    }}
                    customActive={customTypeActive}
                    onCustomActiveChange={(active) => {
                      setCustomTypeActive(active);
                      if (active) setFormType('autre');
                    }}
                    customValue={customTypeText}
                    onCustomValueChange={setCustomTypeText}
                    otherButtonLabel="Autre (+)"
                    otherPlaceholder="Ex: Rapport audit ponctuel, Passation de service..."
                  />
                </div>

                <div>
                  <SelectWithOther
                    label="Période d'activité"
                    mode="enum"
                    value={formPeriod}
                    options={[
                      { value: 'aujourd_hui', label: "Aujourd'hui" },
                      { value: '7_jours', label: '7 derniers jours' },
                      { value: '30_jours', label: '30 derniers jours (Mois)' },
                      { value: 'personnalise', label: 'Période personnalisée' },
                    ]}
                    onChange={(val) => setFormPeriod(val as LocalReport['period'])}
                    customActive={customPeriodActive}
                    onCustomActiveChange={setCustomPeriodActive}
                    customValue={customPeriodText}
                    onCustomValueChange={setCustomPeriodText}
                    otherButtonLabel="Autre (+)"
                    otherPlaceholder="Ex: Garde de nuit, Shift matin, Quinzaine..."
                  />
                </div>

                {formPeriod === 'personnalise' && (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Date de début
                      </label>
                      <input
                        type="date"
                        value={customStart}
                        onChange={(e) => setCustomStart(e.target.value)}
                        className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 text-xs text-slate-900 dark:text-slate-100 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Date de fin
                      </label>
                      <input
                        type="date"
                        value={customEnd}
                        onChange={(e) => setCustomEnd(e.target.value)}
                        className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 text-xs text-slate-900 dark:text-slate-100 tabular-nums"
                      />
                    </div>
                  </>
                )}

                {(formMode === 'personnalise' || currentFormConfig.sections.general.showPriority !== false) && (
                  <div className="sm:col-span-2 lg:col-span-3">
                    <RadioGroupWithOther
                      name="report-priority-choice"
                      label="Niveau de priorité"
                      mode="enum"
                      value={formPriority}
                      options={[
                        { value: 'normal', label: 'Normal', description: 'Suivi standard' },
                        { value: 'urgent', label: 'Urgent', description: 'Examen rapide requis' },
                        { value: 'critique', label: 'Critique', description: 'Escalade hiérarchique immédiate' },
                      ]}
                      onChange={(val) => setFormPriority(val as ReportPriority)}
                      customActive={customPriorityActive}
                      onCustomActiveChange={setCustomPriorityActive}
                      customValue={customPriorityText}
                      onCustomValueChange={setCustomPriorityText}
                      otherLabel="Autre (+)"
                      otherPlaceholder="Ex: Confidentiel Direction, Réexamen suite à contrôle..."
                      columnsClassName="grid grid-cols-2 sm:grid-cols-4 gap-2"
                    />
                  </div>
                )}

                {(formMode === 'personnalise' || currentFormConfig.sections.general.showNotes) && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Notes internes & références de pièces
                    </label>
                    <input
                      type="text"
                      value={formNotes}
                      onChange={(e) => setFormNotes(e.target.value)}
                      placeholder="Ex: Références de bordereaux, numéros de lots ou observations internes..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                    />
                  </div>
                )}

                {/* Données d'auteur authentifié vérifiées (lecture seule) */}
                <div className="rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-2.5 text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-bold text-slate-800 dark:text-white">Auteur certifié : </span>
                  <span>{user?.displayName} ({user?.agencyId || 'Centrale'})</span>
                </div>
              </div>
            </ReportAccordionSection>
          )}

          {/* Section 2 : Résumé Exécutif */}
          {isSectionVisible(currentFormConfig, 'summary', formMode) && (
            <ReportAccordionSection
              id="summary"
              title={`${currentFormConfig.sections.summary.title || '2. Résumé Exécutif & Synthèse globale'}${currentFormConfig.sections.summary.required ? ' *' : ''}`}
              subtitle={formExecutiveSummary.trim() ? formExecutiveSummary.trim() : currentFormConfig.summaryHelperText}
              icon={<FileText className="h-4 w-4 text-blue-600 dark:text-blue-400" />}
              badge={formExecutiveSummary.trim() ? `${formExecutiveSummary.length}/500` : currentFormConfig.sections.summary.required ? 'Requis' : 'Optionnel'}
              badgeTone={formExecutiveSummary.trim() ? 'emerald' : currentFormConfig.sections.summary.required ? 'amber' : 'neutral'}
              isOpen={!collapsedSections.summary}
              onToggle={() => toggleSection('summary')}
            >
              <div className="space-y-2">
                <textarea
                  rows={3}
                  maxLength={500}
                  value={formExecutiveSummary}
                  onChange={(e) => setFormExecutiveSummary(e.target.value)}
                  placeholder={currentFormConfig.summaryPlaceholder}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500">
                  <span>{currentFormConfig.summaryHelperText}</span>
                  <span className="tabular-nums">{formExecutiveSummary.length} / 500 caractères</span>
                </div>
              </div>
            </ReportAccordionSection>
          )}

          {/* Section 3 : Métriques opérationnelles réelles (Dexie Offline-First) */}
          {isSectionVisible(currentFormConfig, 'metrics', formMode) && (
            <ReportAccordionSection
              id="metrics"
              title={currentFormConfig.sections.metrics.title || '3. Données Opérationnelles Vérifiées (Calcul Automatique)'}
              subtitle={
                personalMetrics
                  ? `${personalMetrics.operationsCompleted}/${personalMetrics.operationsTotal} missions · $${personalMetrics.amountUSD.toLocaleString('fr-FR')} · ${personalMetrics.amountCDF.toLocaleString('fr-FR')} CDF`
                  : 'Calcul automatique depuis vos données locales'
              }
              icon={<Sparkles className="h-4 w-4 text-amber-500" />}
              badge="Auto"
              badgeTone="blue"
              isOpen={!collapsedSections.metrics}
              onToggle={() => toggleSection('metrics')}
              headerAction={
                <button
                  type="button"
                  onClick={refreshMetrics}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                  title="Recalculer les métriques"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span className="hidden sm:inline">Recalculer</span>
                </button>
              }
            >
              {personalMetrics && (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                  {visibleMetricCards.showMissions && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">Missions exécutées</span>
                      <p className="mt-0.5 text-base font-black text-slate-900 dark:text-white tabular-nums">
                        {personalMetrics.operationsCompleted} / {personalMetrics.operationsTotal}
                      </p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">Taux : {personalMetrics.operationsTotal > 0 ? Math.round((personalMetrics.operationsCompleted / personalMetrics.operationsTotal) * 100) : 100}%</p>
                    </div>
                  )}
                  {visibleMetricCards.showUsdVolume && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">Flux Traités (USD)</span>
                      <p className="mt-0.5 text-base font-black text-emerald-700 dark:text-emerald-400 tabular-nums">
                        ${personalMetrics.amountUSD.toLocaleString('fr-FR')}
                      </p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500">Devise USD</p>
                    </div>
                  )}
                  {visibleMetricCards.showCdfVolume && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">Flux Traités (CDF)</span>
                      <p className="mt-0.5 text-base font-black text-blue-700 dark:text-blue-400 tabular-nums">
                        {personalMetrics.amountCDF.toLocaleString('fr-FR')} CDF
                      </p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500">Devise CDF</p>
                    </div>
                  )}
                  {visibleMetricCards.showBilletage && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">Billetages Vérifiés</span>
                      <p className="mt-0.5 text-sm font-black text-amber-700 dark:text-amber-400 tabular-nums">
                        ${personalMetrics.billetageTotalUSD.toLocaleString('fr-FR')} / {personalMetrics.billetageTotalCDF.toLocaleString('fr-FR')} CDF
                      </p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500">USD &amp; CDF séparés</p>
                    </div>
                  )}
                  {visibleMetricCards.showDiscrepancy && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">Écart Caisse</span>
                      <p className={`mt-0.5 text-base font-black tabular-nums ${personalMetrics.discrepancyUSD !== 0 || personalMetrics.discrepancyCDF !== 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-white'}`}>
                        ${personalMetrics.discrepancyUSD} / {personalMetrics.discrepancyCDF} CDF
                      </p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500">{personalMetrics.discrepancyUSD === 0 && personalMetrics.discrepancyCDF === 0 ? 'Caisse équilibrée' : 'Écart constaté'}</p>
                    </div>
                  )}
                </div>
              )}
            </ReportAccordionSection>
          )}
          </div>

          {/* Groupe thématique 2 : Activités & Résultats */}
          {(isSectionVisible(currentFormConfig, 'category', formMode) ||
            isSectionVisible(currentFormConfig, 'activities', formMode) ||
            isSectionVisible(currentFormConfig, 'results', formMode)) && (
          <div className="space-y-3">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-1">
              Activités &amp; Résultats
            </p>

          {/* Section 4 : Volet Adaptatif & Spécifique au Métier */}
          {isSectionVisible(currentFormConfig, 'category', formMode) && (
            <ReportAccordionSection
              id="category"
              title={currentFormConfig.sections.category.title || '4. Déclarations Spécifiques & Volet Métier Adaptatif'}
              subtitle={`Champs adaptés au profil ${currentFormConfig.shortLabel}`}
              icon={<Briefcase className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />}
              badge={currentFormConfig.shortLabel}
              badgeTone="neutral"
              isOpen={!collapsedSections.category}
              onToggle={() => toggleSection('category')}
            >
              <ReportAdaptiveCategoryForm
                category={activeCategory}
                onCategoryChange={(cat) => {
                  setActiveCategory(cat);
                  setCategoryFieldErrors({});
                  setCategoryData((prev) => ({ ...getDefaultCategoryData(cat), ...prev }));
                  const mappedProfile = CATEGORY_TO_PROFILE[cat];
                  if (mappedProfile && mappedProfile !== currentFormConfig.profile) {
                    setSelectedProfile(mappedProfile);
                  }
                }}
                data={categoryData}
                onChange={(updater) => {
                  setCategoryFieldErrors({});
                  setCategoryData(updater);
                }}
                formConfig={currentFormConfig}
                formMode={formMode}
                fieldErrors={categoryFieldErrors}
              />
            </ReportAccordionSection>
          )}

          {/* Section 5 : Activités Réalisées */}
          {isSectionVisible(currentFormConfig, 'activities', formMode) && (
            <ReportAccordionSection
              id="activities"
              title={`${currentFormConfig.sections.activities.title || '5. Activités Réalisées'}${currentFormConfig.sections.activities.required ? ' *' : ''}`}
              subtitle={
                activities.length > 0
                  ? `${activities.length} activité(s) renseignée(s)`
                  : 'Détaillez les tâches réalisées sur la période'
              }
              icon={<Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />}
              badge={String(activities.length)}
              badgeTone={activities.length > 0 ? 'emerald' : currentFormConfig.sections.activities.required ? 'amber' : 'neutral'}
              isOpen={!collapsedSections.activities}
              onToggle={() => toggleSection('activities')}
              headerAction={
                <button
                  type="button"
                  onClick={() => {
                    setCollapsedSections((prev) => ({ ...prev, activities: false }));
                    setActivities((cur) => [
                      ...cur,
                      {
                        id: `act-${Date.now()}-${cur.length + 1}`,
                        title: '',
                        description: '',
                        responsibleName: user?.displayName || 'Agent',
                        date: new Date().toISOString().slice(0, 10),
                        location: user?.agencyId || 'Agence',
                        status: 'realisee',
                        result: '',
                      },
                    ]);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-slate-900 dark:bg-slate-100 px-2.5 py-1.5 text-[11px] font-bold text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Ajouter</span>
                </button>
              }
            >
              <div className="space-y-3">
                {activities.length === 0 ? (
                  <p className="py-3 text-center text-xs text-slate-400 dark:text-slate-500">
                    Aucune activité ajoutée. Cliquez sur « + » pour détailler vos tâches.
                  </p>
                ) : (
                    activities.map((act, idx) => (
                      <div key={act.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-700 dark:text-slate-300 tabular-nums">Activité #{idx + 1}</span>
                          <button
                            type="button"
                            onClick={() => setActivities((cur) => cur.filter((a) => a.id !== act.id))}
                            className="text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={act.title}
                            onChange={(e) => {
                              const val = e.target.value;
                              setActivities((cur) => cur.map((a) => (a.id === act.id ? { ...a, title: val } : a)));
                            }}
                            placeholder="Intitulé de l'activité (ex: Accueil client & opérations de versement)"
                            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                          />
                          <SelectWithOther
                            mode="enum"
                            value={act.status}
                            options={[
                              { value: 'realisee', label: 'Réalisée' },
                              { value: 'partiellement_realisee', label: 'Partiellement réalisée' },
                              { value: 'en_cours', label: 'En cours' },
                              { value: 'non_realisee', label: 'Non réalisée' },
                            ]}
                            onChange={(val) => {
                              const nextStatus = val as ActivityStatus;
                              setActivities((cur) => cur.map((a) => (a.id === act.id ? { ...a, status: nextStatus } : a)));
                            }}
                            customValue={act.result || ''}
                            onCustomValueChange={(customVal) => {
                              setActivities((cur) => cur.map((a) => (a.id === act.id ? { ...a, result: customVal } : a)));
                            }}
                            otherButtonLabel="Autre (+)"
                            otherPlaceholder="Précisez l'état réel ou le résultat obtenu..."
                          />
                        </div>
                        <textarea
                          rows={2}
                          value={act.description}
                          onChange={(e) => {
                            const val = e.target.value;
                            setActivities((cur) => cur.map((a) => (a.id === act.id ? { ...a, description: val } : a)));
                          }}
                          placeholder="Description des tâches accomplies, résultat obtenu..."
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                        />
                      </div>
                    ))
                  )}
              </div>
            </ReportAccordionSection>
          )}

          {/* Section 6 : Résultats Obtenus & Taux de Réalisation */}
          {isSectionVisible(currentFormConfig, 'results', formMode) && (
            <ReportAccordionSection
              id="results"
              title={currentFormConfig.sections.results.title || '6. Résultats Obtenus & Objectifs'}
              subtitle={
                quantitativeData.length + results.length > 0
                  ? `${quantitativeData.length} indicateur(s) · ${results.length} objectif(s)`
                  : 'Indicateurs quantitatifs et taux de réalisation'
              }
              icon={<CheckCircle2 className="h-4 w-4 text-blue-600 dark:text-blue-400" />}
              badge={String(quantitativeData.length + results.length)}
              badgeTone={quantitativeData.length + results.length > 0 ? 'blue' : 'neutral'}
              isOpen={!collapsedSections.results}
              onToggle={() => toggleSection('results')}
              headerAction={
                <button
                  type="button"
                  onClick={() => {
                    setCollapsedSections((prev) => ({ ...prev, results: false }));
                    setResults((cur) => [
                      ...cur,
                      {
                        id: `res-${Date.now()}-${cur.length + 1}`,
                        objective: '',
                        indicator: '',
                        targetValue: 10,
                        achievedValue: 10,
                        rate: 100,
                      },
                    ]);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-slate-900 dark:bg-slate-100 px-2.5 py-1.5 text-[11px] font-bold text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Objectif</span>
                </button>
              }
            >
              <div className="space-y-3">
                {quantitativeData.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Indicateurs quantitatifs du profil ({currentFormConfig.shortLabel})
                    </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {quantitativeData.map((item) => (
                          <div
                            key={item.id}
                            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-900 dark:text-white">{item.indicator}</span>
                              {item.unit && (
                                <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                                  {item.unit}
                                </span>
                              )}
                            </div>
                            <div className="grid grid-cols-3 gap-2 items-center">
                              <div>
                                <span className="block text-[10px] text-slate-400">Prévu</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={item.planned}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    setQuantitativeData((cur) =>
                                      cur.map((q) =>
                                        q.id === item.id
                                          ? { ...q, planned: val, variance: q.achieved - val }
                                          : q
                                      )
                                    );
                                  }}
                                  className="mt-0.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-xs tabular-nums text-slate-900 dark:text-slate-100 outline-none"
                                />
                              </div>
                              <div>
                                <span className="block text-[10px] text-slate-400">Réalisé</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={item.achieved}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    setQuantitativeData((cur) =>
                                      cur.map((q) =>
                                        q.id === item.id
                                          ? { ...q, achieved: val, variance: val - q.planned }
                                          : q
                                      )
                                    );
                                  }}
                                  className="mt-0.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400 outline-none"
                                />
                              </div>
                              <div>
                                <span className="block text-[10px] text-slate-400">Écart</span>
                                <span
                                  className={`mt-0.5 inline-block rounded-md px-2 py-1 text-xs font-bold tabular-nums ${
                                    item.variance >= 0
                                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                                  }`}
                                >
                                  {item.variance > 0 ? `+${item.variance}` : item.variance}
                                </span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {results.length === 0 ? (
                    <p className="py-2 text-center text-xs text-slate-400 dark:text-slate-500">
                      Optionnel : ajoutez des objectifs chiffrés pour calculer automatiquement votre taux d'accomplissement.
                    </p>
                  ) : (
                    results.map((res) => (
                      <div key={res.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 grid grid-cols-1 sm:grid-cols-4 gap-2 items-center">
                        <input
                          type="text"
                          value={res.objective}
                          onChange={(e) => {
                            const val = e.target.value;
                            setResults((cur) => cur.map((r) => (r.id === res.id ? { ...r, objective: val } : r)));
                          }}
                          placeholder="Objectif (ex: Servir 30 clients)"
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none sm:col-span-2"
                        />
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            value={res.targetValue}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              const rate = val > 0 ? Math.round((res.achievedValue / val) * 100) : 0;
                              setResults((cur) => cur.map((r) => (r.id === res.id ? { ...r, targetValue: val, rate } : r)));
                            }}
                            placeholder="Prévu"
                            className="w-1/2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 tabular-nums outline-none"
                          />
                          <input
                            type="number"
                            value={res.achievedValue}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              const rate = res.targetValue > 0 ? Math.round((val / res.targetValue) * 100) : 0;
                              setResults((cur) => cur.map((r) => (r.id === res.id ? { ...r, achievedValue: val, rate } : r)));
                            }}
                            placeholder="Réalisé"
                            className="w-1/2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums outline-none"
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="rounded-md bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-900/60 px-2.5 py-1 text-xs font-bold text-emerald-800 dark:text-emerald-300 tabular-nums">
                            Taux : {res.rate}%
                          </span>
                          <button
                            type="button"
                            onClick={() => setResults((cur) => cur.filter((r) => r.id !== res.id))}
                            className="text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
              </div>
            </ReportAccordionSection>
          )}
          </div>
          )}

          {/* Groupe thématique 3 : Difficultés & Recommandations */}
          {(isSectionVisible(currentFormConfig, 'difficulties', formMode) ||
            isSectionVisible(currentFormConfig, 'recom', formMode)) && (
          <div className="space-y-3">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-1">
              Difficultés &amp; Recommandations
            </p>

          {/* Section 7 : Difficultés & Incidents */}
          {isSectionVisible(currentFormConfig, 'difficulties', formMode) && (
            <ReportAccordionSection
              id="difficulties"
              title={currentFormConfig.sections.difficulties.title || '7. Difficultés & Incidents Rencontrés'}
              subtitle={
                difficulties.length + incidents.length > 0
                  ? `${difficulties.length + incidents.length} point(s) signalé(s)`
                  : 'Optionnel · Signalez tout incident ou blocage'
              }
              icon={<AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />}
              badge={String(difficulties.length + incidents.length)}
              badgeTone={difficulties.length + incidents.length > 0 ? 'rose' : 'neutral'}
              isOpen={!collapsedSections.difficulties}
              onToggle={() => toggleSection('difficulties')}
              headerAction={
                <button
                  type="button"
                  onClick={() => {
                    setCollapsedSections((prev) => ({ ...prev, difficulties: false }));
                    setDifficulties((cur) => [
                      ...cur,
                      {
                        id: `diff-${Date.now()}-${cur.length + 1}`,
                        issue: '',
                        date: new Date().toISOString().slice(0, 10),
                        severity: 'moyenne',
                        impact: '',
                        actionTaken: '',
                        status: 'en_cours',
                      },
                    ]);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-slate-900 dark:bg-slate-100 px-2.5 py-1.5 text-[11px] font-bold text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Signaler</span>
                </button>
              }
            >
              <div className="space-y-3">
                {difficulties.length === 0 ? (
                  <p className="py-2 text-center text-xs text-slate-400 dark:text-slate-500">
                    Aucune difficulté ni incident signalé.
                  </p>
                ) : (
                    difficulties.map((diff) => (
                      <div key={diff.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex-1">
                            <SelectWithOther
                              mode="enum"
                              value={diff.severity}
                              options={[
                                { value: 'faible', label: 'Gravité Faible' },
                                { value: 'moyenne', label: 'Gravité Moyenne' },
                                { value: 'importante', label: 'Gravité Importante' },
                                { value: 'critique', label: 'Critique / Bloquant' },
                              ]}
                              onChange={(val) => {
                                const nextSev = val as DifficultySeverity;
                                setDifficulties((cur) => cur.map((d) => (d.id === diff.id ? { ...d, severity: nextSev } : d)));
                              }}
                              customValue={diff.impact || ''}
                              onCustomValueChange={(customVal) => {
                                setDifficulties((cur) => cur.map((d) => (d.id === diff.id ? { ...d, impact: customVal } : d)));
                              }}
                              otherButtonLabel="Autre (+)"
                              otherPlaceholder="Précisez le niveau d'urgence ou l'impact..."
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => setDifficulties((cur) => cur.filter((d) => d.id !== diff.id))}
                            className="p-2 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={diff.issue}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDifficulties((cur) => cur.map((d) => (d.id === diff.id ? { ...d, issue: val } : d)));
                          }}
                          placeholder="Description du problème (ex: coupure réseau, manque de liquidités USD...)"
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                        />
                        <input
                          type="text"
                          value={diff.actionTaken}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDifficulties((cur) => cur.map((d) => (d.id === diff.id ? { ...d, actionTaken: val } : d)));
                          }}
                          placeholder="Action corrective entreprise..."
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-600 dark:text-slate-300 placeholder:text-slate-400 outline-none"
                        />
                      </div>
                    ))
                  )}
              </div>
            </ReportAccordionSection>
          )}

          {/* Section 8 : Recommandations & Décisions demandées */}
          {isSectionVisible(currentFormConfig, 'recom', formMode) && (
            <ReportAccordionSection
              id="recom"
              title={currentFormConfig.sections.recom.title || '8. Recommandations & Décisions Demandées'}
              subtitle={
                recommendations.length > 0
                  ? `${recommendations.length} recommandation(s) ajoutée(s)`
                  : 'Optionnel · Suggestions et besoins matériels'
              }
              icon={<ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />}
              badge={String(recommendations.length)}
              badgeTone={recommendations.length > 0 ? 'emerald' : 'neutral'}
              isOpen={!collapsedSections.recom}
              onToggle={() => toggleSection('recom')}
              headerAction={
                <button
                  type="button"
                  onClick={() => {
                    setCollapsedSections((prev) => ({ ...prev, recom: false }));
                    setRecommendations((cur) => [
                      ...cur,
                      {
                        id: `rec-${Date.now()}-${cur.length + 1}`,
                        recommendation: '',
                        justification: '',
                        priority: 'moyenne',
                        proposedAction: '',
                        assignedTo: 'Responsable Agence',
                        deadline: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
                      },
                    ]);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-slate-900 dark:bg-slate-100 px-2.5 py-1.5 text-[11px] font-bold text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Ajouter</span>
                </button>
              }
            >
              <div className="space-y-3">
                {recommendations.length === 0 ? (
                  <p className="py-2 text-center text-xs text-slate-400 dark:text-slate-500">
                    Optionnel : formulez des suggestions d'amélioration ou besoins matériels.
                  </p>
                ) : (
                    recommendations.map((rec) => (
                      <div key={rec.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <input
                            type="text"
                            value={rec.recommendation}
                            onChange={(e) => {
                              const val = e.target.value;
                              setRecommendations((cur) => cur.map((r) => (r.id === rec.id ? { ...r, recommendation: val } : r)));
                            }}
                            placeholder="Recommandation / proposition..."
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setRecommendations((cur) => cur.filter((r) => r.id !== rec.id))}
                            className="ml-2 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
              </div>
            </ReportAccordionSection>
          )}
          </div>
          )}

          {/* Groupe thématique 4 : Caisse & Validation */}
          {(isSectionVisible(currentFormConfig, 'billetage', formMode) ||
            isSectionVisible(currentFormConfig, 'certification', formMode)) && (
          <div className="space-y-3">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-1">
              Caisse &amp; Validation
            </p>

          {/* Section 9 : Raccordement au Billetage Officiel */}
          {isSectionVisible(currentFormConfig, 'billetage', formMode) && (
            <ReportAccordionSection
              id="billetage"
              title={currentFormConfig.sections.billetage.title || '9. Raccordement au Billetage de Caisse'}
              subtitle={
                linkedBilletageId || (customBilletageActive && customBilletageText.trim())
                  ? 'Billetage rattaché au rapport'
                  : currentFormConfig.sections.billetage.required
                    ? 'Obligatoire pour soumettre ce rapport'
                    : 'Optionnel · Associez un comptage de caisse'
              }
              icon={<Coins className="h-4 w-4 text-amber-600 dark:text-amber-400" />}
              badge={
                linkedBilletageId || (customBilletageActive && customBilletageText.trim())
                  ? 'Lié'
                  : currentFormConfig.sections.billetage.required
                    ? 'Obligatoire'
                    : 'Optionnel'
              }
              badgeTone={
                linkedBilletageId || (customBilletageActive && customBilletageText.trim())
                  ? 'emerald'
                  : currentFormConfig.sections.billetage.required
                    ? 'amber'
                    : 'neutral'
              }
              isOpen={!collapsedSections.billetage}
              onToggle={() => toggleSection('billetage')}
              headerAction={
                onOpenBilletage && (
                  <button
                    type="button"
                    onClick={onOpenBilletage}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    title="Ouvrir le Billetage"
                  >
                    <Coins className="h-3.5 w-3.5 text-amber-500" />
                    <span className="hidden sm:inline">Billetage</span>
                  </button>
                )
              }
            >
              <SelectWithOther
                label={`Associer un enregistrement de billetage existant ${currentFormConfig.sections.billetage.required ? '(Obligatoire pour ce profil)' : '(Optionnel)'}`}
                required={currentFormConfig.sections.billetage.required && !customBilletageActive}
                mode="enum"
                emptyOptionLabel="Aucun billetage directement lié"
                value={linkedBilletageId}
                options={billetages.map((b) => ({
                  value: b.id,
                  label: `${b.reference || b.id} — Total : ${b.calculatedTotal?.toLocaleString('fr-FR')} ${b.currency} (${new Date(b.createdAt).toLocaleDateString('fr-FR')})`,
                }))}
                onChange={setLinkedBilletageId}
                customActive={customBilletageActive}
                onCustomActiveChange={setCustomBilletageActive}
                customValue={customBilletageText}
                onCustomValueChange={setCustomBilletageText}
                otherButtonLabel="Autre (+)"
                otherPlaceholder="Ex: Bordereau caisse physique n°..., Comptage manuel..."
                helperText={
                  currentFormConfig.sections.billetage.explanation ||
                  "Lier un billetage conserve la référence officielle dans le rapport sans modifier l'opération de caisse d'origine."
                }
              />
            </ReportAccordionSection>
          )}

          {/* Section 10 : Attestation d'exactitude & Certification */}
          {isSectionVisible(currentFormConfig, 'certification', formMode) && (
            <ReportAccordionSection
              id="certification"
              title="10. Attestation d'exactitude & Certification"
              subtitle={certifiedAccepted ? 'Attestation validée par votre signature' : 'Confirmation requise avant soumission officielle'}
              icon={<ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />}
              badge={certifiedAccepted ? 'Certifié' : 'Requis'}
              badgeTone={certifiedAccepted ? 'emerald' : 'amber'}
              isOpen={!collapsedSections.certification}
              onToggle={() => toggleSection('certification')}
              tone="emerald"
            >
              <div className="space-y-3">
                <div className="flex items-start gap-3">
                  <input
                    id="cert-check"
                    type="checkbox"
                    checked={certifiedAccepted}
                    onChange={(e) => setCertifiedAccepted(e.target.checked)}
                    className="mt-0.5 h-5 w-5 sm:h-4 sm:w-4 rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <label htmlFor="cert-check" className="text-xs text-emerald-950 dark:text-emerald-200 font-medium cursor-pointer leading-relaxed">
                    <strong>Attestation sur l'honneur :</strong> « {currentFormConfig.sections.certification.statement} »
                  </label>
                </div>
                <CheckboxOtherOption
                  checked={customCertReserveActive}
                  onToggle={setCustomCertReserveActive}
                  customValue={customCertReserveText}
                  onCustomValueChange={setCustomCertReserveText}
                  label="Autre (+) réserve ou observation de certification"
                  description="Cochez pour joindre une réserve, mention spéciale ou précision sous votre signature."
                  placeholder="Ex: Sous réserve de vérification d'un reçu mobile en cours..."
                />
                <p className="text-[10px] text-emerald-800/80 dark:text-emerald-300/80">
                  Conformément à la politique d'audit Ets AMANI, votre identité authentifiée ({user?.displayName || user?.email}), l'horodatage et l'adresse réseau sont consignés dans les journaux d'audit officiels.
                </p>
              </div>
            </ReportAccordionSection>
          )}
          </div>
          )}

          {/* Actions de sauvegarde & soumission */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-slate-200 dark:border-slate-800 pt-4">
            <button
              type="button"
              onClick={() => setShowEditor(false)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              Annuler
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleSaveReport(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-xs font-bold text-slate-800 dark:text-slate-100 shadow-xs hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50"
              >
                <FileEdit className="h-4 w-4 text-amber-500" />
                <span>{isSaving ? 'Enregistrement...' : 'Enregistrer le brouillon'}</span>
              </button>

              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleSaveReport(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-slate-800 dark:hover:bg-emerald-500 disabled:opacity-50"
              >
                <Send className="h-4 w-4 text-emerald-400 dark:text-white" />
                <span>{isSaving ? 'Transmission...' : 'Soumettre officiellement'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RECHERCHE & FILTRES */}
      {!showEditor && activeTab !== 'accounting' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher par référence, titre, auteur..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 py-2 pl-10 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
              />
            </div>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
            >
              <option value="all">Tous les types de rapports</option>
              {Object.entries(REPORT_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
            >
              <option value="all">Tous les statuts</option>
              {Object.entries(REPORT_STATUS_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>

            <select
              value={syncFilter}
              onChange={(e) => setSyncFilter(e.target.value as 'all' | 'pending' | 'synced')}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
            >
              <option value="all">Tous statuts de sync</option>
              <option value="pending">En attente de sync (Local)</option>
              <option value="synced">Synchronisé (Serveur)</option>
            </select>

            {isGlobalRole ? (
              <select
                value={agencyFilter}
                onChange={(e) => setAgencyFilter(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
              >
                <option value="all">Toutes les agences</option>
                {agencies.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {ag.name} ({ag.code})
                  </option>
                ))}
              </select>
            ) : (
              <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                <Building2 className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                <span className="truncate">{user?.agencyId || 'Agence Locale'}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TABLEAU DE SUIVI DES AGENTS & RAPPORTS ATTENDUS (POUR ADMIN AGENCE ET DG) */}
      {!showEditor && activeTab === 'tracking' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <Users className="h-5 w-5 text-purple-600 dark:text-purple-400" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Tableau de Bord : Rapports Attendus & Reçus par Agent
                </h3>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Suivi nominatif de la conformité des déclarations, rapports soumis, validés ou retournés de l'agence.
              </p>
            </div>

            {isAgencyAdmin && (
              <button
                type="button"
                onClick={() => {
                  setConsolidationTitle(`Synthèse Agence ${user?.agencyId} — ${new Date().toLocaleDateString('fr-FR')}`);
                  setShowConsolidateModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-900 dark:bg-blue-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-blue-800 dark:hover:bg-blue-600 transition shadow-xs"
              >
                <Layers className="h-4 w-4 text-blue-300" />
                <span>Générer Synthèse Consolidée</span>
              </button>
            )}
          </div>

          {/* Synthèse des compteurs d'agence */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3.5">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Agents inscrits</span>
              <p className="mt-1 text-xl font-black text-slate-900 dark:text-white tabular-nums">{agencyUsers.length}</p>
              <p className="text-[10px] text-slate-400 dark:text-slate-500">Effectif opérationnel</p>
            </div>
            <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/40 p-3.5">
              <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-400">Rapports Soumis</span>
              <p className="mt-1 text-xl font-black text-blue-950 dark:text-blue-200 tabular-nums">
                {reports.filter((r) => r.status === 'soumis' || r.status === 'recu' || r.status === 'en_examen').length}
              </p>
              <p className="text-[10px] text-blue-600 dark:text-blue-400/80">En attente d'examen</p>
            </div>
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/40 p-3.5">
              <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">Rapports Validés</span>
              <p className="mt-1 text-xl font-black text-emerald-950 dark:text-emerald-200 tabular-nums">
                {reports.filter((r) => r.status === 'traite' || r.status === 'valide').length}
              </p>
              <p className="text-[10px] text-emerald-600 dark:text-emerald-400/80">Certifiés conformes</p>
            </div>
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/40 p-3.5">
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">Retournés / À corriger</span>
              <p className="mt-1 text-xl font-black text-amber-950 dark:text-amber-200 tabular-nums">
                {reports.filter((r) => r.status === 'retourne').length}
              </p>
              <p className="text-[10px] text-amber-600 dark:text-amber-400/80">En cours d'ajustement</p>
            </div>
          </div>

          {/* Liste nominative des agents */}
          {agencyUsers.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">
              Aucun agent opérationnel répertorié pour cette agence dans le cache local.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 dark:bg-slate-800/80 text-[11px] font-bold text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700 uppercase">
                  <tr>
                    <th className="p-3">Agent</th>
                    <th className="p-3">Fonction</th>
                    <th className="p-3">Statut Rapport</th>
                    <th className="p-3">Dernière Référence</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {agencyUsers.map((ag) => {
                    const agentReps = reports.filter((r) => r.createdBy === ag.uid);
                    const latest = agentReps.length > 0 ? agentReps[0] : null;

                    return (
                      <tr key={ag.uid} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition">
                        <td className="p-3 font-bold text-slate-900 dark:text-white">
                          <div className="flex items-center gap-2">
                            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 dark:bg-slate-700 text-[11px] font-black text-white shrink-0">
                              {ag.displayName.charAt(0).toUpperCase()}
                            </div>
                            <div>
                              <span>{ag.displayName}</span>
                              {ag.email && <p className="text-[10px] text-slate-400 dark:text-slate-500 font-normal">{ag.email}</p>}
                            </div>
                          </div>
                        </td>
                        <td className="p-3 text-slate-600 dark:text-slate-300">
                          <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-semibold text-[11px]">
                            {FUNCTION_DISPLAY_LABELS[ag.function as UserFunction] || ag.function || 'Agent'}
                          </span>
                        </td>
                        <td className="p-3">
                          {latest ? (
                            <span
                              className={`rounded-md px-2.5 py-0.5 text-[11px] font-bold ${
                                latest.status === 'traite' || latest.status === 'valide'
                                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                  : latest.status === 'retourne'
                                    ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 font-black'
                                    : latest.status === 'soumis' || latest.status === 'recu'
                                      ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {REPORT_STATUS_LABELS[latest.status] || latest.status}
                            </span>
                          ) : (
                            <span className="rounded-md bg-rose-100 dark:bg-rose-950/60 px-2.5 py-0.5 text-[11px] font-bold text-rose-800 dark:text-rose-300">
                              Rapport Manquant
                            </span>
                          )}
                        </td>
                        <td className="p-3 font-mono text-[11px] tabular-nums">
                          {latest ? (
                            <div>
                              <span className="font-bold text-blue-700 dark:text-blue-400">{latest.reference}</span>
                              <span className="text-slate-400 dark:text-slate-500 text-[10px] block">
                                {new Date(latest.createdAt).toLocaleDateString('fr-FR')}
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500 italic">Aucun rapport soumis</span>
                          )}
                        </td>
                        <td className="p-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {latest && (
                              <button
                                type="button"
                                onClick={() => setSelectedReport(latest)}
                                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                              >
                                Consulter
                              </button>
                            )}
                            {latest && (latest.status === 'soumis' || latest.status === 'recu' || latest.status === 'en_examen') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleApprove(latest)}
                                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-500"
                                >
                                  Valider
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenReturnModal(latest)}
                                  className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-amber-500"
                                >
                                  Retourner
                                </button>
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
      )}

      {/* ÉTATS COMPTABLES OPÉRATIONNELS MULTI-DEVISES (JOURNAL, RÉSULTAT & BILAN LIQUIDITÉS) */}
      {!showEditor && activeTab === 'accounting' && canViewAccounting && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div className="flex items-start gap-3">
              <OfficialLogo size="lg" />
              <div>
                <div className="flex items-center gap-2">
                  <Calculator className="h-4 w-4 text-emerald-600 dark:text-emerald-400 print:hidden" />
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Ets AMANI — Comptabilité Opérationnelle &amp; États Financiers (USD / CDF)
                  </h3>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Consolidation du grand livre, résultat d&apos;exploitation (commissions, FX, ajustements), liquidités par agence et créances en cours.
                </p>
              </div>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2 text-xs">
              <select
                value={accountingPeriod}
                onChange={(e) => setAccountingPeriod(e.target.value as 'aujourd_hui' | '7_jours' | '30_jours')}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-semibold text-slate-700 dark:text-slate-200"
              >
                <option value="aujourd_hui">Aujourd&apos;hui</option>
                <option value="7_jours">7 derniers jours</option>
                <option value="30_jours">30 derniers jours</option>
              </select>

              {isGlobalRole && (
                <select
                  value={agencyFilter}
                  onChange={(e) => setAgencyFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-semibold text-slate-700 dark:text-slate-200"
                >
                  <option value="all">Toutes les agences</option>
                  {agencies.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                disabled={!accountingStatement}
                onClick={() => accountingStatement && exportAccountingStatement(accountingStatement, 'csv')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                Export CSV
              </button>
              <button
                type="button"
                disabled={!accountingStatement}
                onClick={() => accountingStatement && exportAccountingStatement(accountingStatement, 'json')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5 text-blue-600" />
                Export JSON
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 px-3 py-2 font-bold text-white"
              >
                <Printer className="h-3.5 w-3.5" />
                Imprimer
              </button>
            </div>
          </div>

          {loadingAccounting || !accountingStatement ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Calcul des états comptables consolidés...
            </div>
          ) : (
            <div className="space-y-6">
              {/* Compte de Résultat Opérationnel USD & CDF */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(['USD', 'CDF'] as const).map((cur) => {
                  const inc = accountingStatement.incomeByCurrency[cur];
                  const fmt = (v: number) =>
                    cur === 'USD'
                      ? `${v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`
                      : `${Math.round(v).toLocaleString('fr-FR')} FC`;

                  return (
                    <div
                      key={cur}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 space-y-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-black text-sm text-slate-900 dark:text-white">
                          Résultat Opérationnel — {cur}
                        </span>
                        <span className="rounded bg-slate-200/80 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-bold">
                          {inc.entriesCount} écriture(s)
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-100 dark:border-slate-800">
                          <span className="text-[10px] text-slate-400 font-bold uppercase">Commissions &amp; Frais</span>
                          <p className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                            {fmt(inc.commissionsAndFees)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-100 dark:border-slate-800">
                          <span className="text-[10px] text-slate-400 font-bold uppercase">Marge Change FX</span>
                          <p className="font-mono font-bold text-blue-700 dark:text-blue-400">
                            {fmt(inc.fxNetResult)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-100 dark:border-slate-800">
                          <span className="text-[10px] text-slate-400 font-bold uppercase">Ajustements Inventaire</span>
                          <p className="font-mono font-bold text-amber-700 dark:text-amber-400">
                            {fmt(inc.inventoryAdjustments)}
                          </p>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-100 dark:border-slate-800">
                          <span className="text-[10px] text-slate-400 font-bold uppercase">Résultat Net Période</span>
                          <p className="font-mono font-black text-slate-900 dark:text-white">
                            {fmt(inc.netOperatingIncome)}
                          </p>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        Volumes traités : Dépôts {fmt(inc.grossDepositVolume)} • Retraits {fmt(inc.grossWithdrawalVolume)}
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Créances & Transferts en transit */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Créances Restantes USD</span>
                  <p className="mt-1 font-mono font-black text-slate-900 dark:text-white">
                    {accountingStatement.receivablesAndTransfers.outstandingDebtsUSD.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} $
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Créances Restantes CDF</span>
                  <p className="mt-1 font-mono font-black text-slate-900 dark:text-white">
                    {Math.round(accountingStatement.receivablesAndTransfers.outstandingDebtsCDF).toLocaleString('fr-FR')} FC
                  </p>
                  <span className="text-[10px] text-rose-600 font-semibold">
                    {accountingStatement.receivablesAndTransfers.overdueDebtsCount} en retard
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Transferts en Transit USD</span>
                  <p className="mt-1 font-mono font-black text-indigo-700 dark:text-indigo-400">
                    {accountingStatement.receivablesAndTransfers.inTransitTransfersUSD.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} $
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                  <span className="text-[10px] font-bold uppercase text-slate-400">Transferts en Transit CDF</span>
                  <p className="mt-1 font-mono font-black text-indigo-700 dark:text-indigo-400">
                    {Math.round(accountingStatement.receivablesAndTransfers.inTransitTransfersCDF).toLocaleString('fr-FR')} FC
                  </p>
                  <span className="text-[10px] text-slate-500">
                    {accountingStatement.receivablesAndTransfers.inTransitTransfersCount} en cours
                  </span>
                </div>
              </div>

              {/* Balance de liquidité par agence */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Bilan des Liquidités par Agence (Cash Physique &amp; Crédit Virtuel)
                </h4>
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] font-bold uppercase text-slate-500">
                      <tr>
                        <th className="p-3">Agence</th>
                        <th className="p-3 text-right">Cash USD</th>
                        <th className="p-3 text-right">Virtuel USD</th>
                        <th className="p-3 text-right">Cash CDF</th>
                        <th className="p-3 text-right">Virtuel CDF</th>
                        <th className="p-3 text-center">Caisses ouvertes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {accountingStatement.agencyBalances.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="p-6 text-center text-slate-400">
                            Aucun solde comptable enregistré pour ce périmètre.
                          </td>
                        </tr>
                      ) : (
                        accountingStatement.agencyBalances.map((row) => (
                          <tr key={row.agencyId}>
                            <td className="p-3 font-bold text-slate-900 dark:text-white">{row.agencyName}</td>
                            <td className="p-3 text-right font-mono tabular-nums">{row.physicalCashUSD.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} $</td>
                            <td className="p-3 text-right font-mono tabular-nums text-blue-700 dark:text-blue-400">{row.virtualCreditUSD.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} $</td>
                            <td className="p-3 text-right font-mono tabular-nums">{Math.round(row.physicalCashCDF).toLocaleString('fr-FR')} FC</td>
                            <td className="p-3 text-right font-mono tabular-nums text-blue-700 dark:text-blue-400">{Math.round(row.virtualCreditCDF).toLocaleString('fr-FR')} FC</td>
                            <td className="p-3 text-center font-bold">{row.openSessionsCount}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Journal Chronologique des Écritures */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Journal Chronologique ({accountingStatement.journalEntries.length} écritures)
                </h4>
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/70 text-[10px] font-bold uppercase text-slate-500">
                      <tr>
                        <th className="p-3">Date &amp; Réf</th>
                        <th className="p-3">Agence &amp; Acteur</th>
                        <th className="p-3">Libellé</th>
                        <th className="p-3 text-right">Cash (+/-)</th>
                        <th className="p-3 text-right">Virtuel (+/-)</th>
                        <th className="p-3 text-right">Frais / Comm.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {accountingStatement.journalEntries.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="p-6 text-center text-slate-400">
                            Aucune écriture comptable sur la période sélectionnée.
                          </td>
                        </tr>
                      ) : (
                        accountingStatement.journalEntries.slice(0, 100).map((j) => (
                          <tr key={j.id}>
                            <td className="p-3">
                              <p className="font-mono font-bold text-slate-900 dark:text-white">{j.reference}</p>
                              <p className="text-[10px] text-slate-400">{new Date(j.timestamp).toLocaleString('fr-FR')}</p>
                            </td>
                            <td className="p-3">
                              <p className="font-semibold text-slate-800 dark:text-slate-200">{j.agencyName}</p>
                              <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                                <ActorBadge
                                  name={j.actorName}
                                  size="xxs"
                                  maxNameLength={16}
                                />
                              </div>
                            </td>
                            <td className="p-3">
                              <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold mr-1.5">
                                {j.currency}
                              </span>
                              <span className="text-slate-700 dark:text-slate-300">{j.label}</span>
                            </td>
                            <td className="p-3 text-right font-mono font-bold tabular-nums">
                              {j.physicalCashDelta >= 0 ? `+${j.physicalCashDelta}` : j.physicalCashDelta}
                            </td>
                            <td className="p-3 text-right font-mono font-bold tabular-nums">
                              {j.virtualCreditDelta >= 0 ? `+${j.virtualCreditDelta}` : j.virtualCreditDelta}
                            </td>
                            <td className="p-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                              {j.feeDelta}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* LISTE DES RAPPORTS */}
      {!showEditor && activeTab !== 'tracking' && activeTab !== 'accounting' && (
        <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
              {activeTab === 'drafts'
                ? `Mes Brouillons en cours (${filteredReports.length})`
                : activeTab === 'returned'
                  ? `Rapports retournés pour correction (${filteredReports.length})`
                  : activeTab === 'submitted'
                    ? `Rapports soumis en attente (${filteredReports.length})`
                    : activeTab === 'processed'
                      ? `Rapports traités & validés (${filteredReports.length})`
                      : `Tous les rapports (${filteredReports.length})`}
            </h3>
            <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
              {filteredReports.length} élément(s) affiché(s)
            </span>
          </div>

          {filteredReports.length === 0 ? (
            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 mb-3">
                <FileText size={22} strokeWidth={1.7} />
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Aucun rapport
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Créez un rapport ; il suivra le circuit de validation de votre agence.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredReports.map((rep) => {
                const isMine = rep.createdBy === user?.uid;
                const canEdit = canPerformReportAction('reports.edit_own', user, rep);
                const canReview = canPerformReportAction('reports.review', user, rep);

                return (
                  <div
                    key={rep.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/40 px-2.5 rounded-xl transition"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold tabular-nums text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded-md">
                          {rep.reference}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 font-bold ${
                            rep.status === 'traite' || rep.status === 'valide'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : rep.status === 'retourne'
                                ? 'bg-amber-200 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200 font-black'
                                : rep.status === 'soumis' || rep.status === 'recu'
                                  ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {REPORT_STATUS_LABELS[rep.status] || rep.status}
                        </span>
                        {rep.priority === 'critique' && (
                          <span className="rounded-md bg-red-100 dark:bg-red-950/60 px-2 py-0.5 font-black text-red-800 dark:text-red-300">
                            Critique
                          </span>
                        )}
                        <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-slate-600 dark:text-slate-300">
                          {REPORT_TYPE_LABELS[rep.type] || rep.type}
                        </span>
                      </div>

                      <p className="font-bold text-sm text-slate-900 dark:text-white truncate">{rep.title}</p>
                      <p className="text-slate-500 dark:text-slate-400 text-xs line-clamp-1">{rep.summary}</p>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-400 dark:text-slate-400 tabular-nums">
                        <span className="inline-flex items-center gap-1 min-w-0">
                          <ActorBadge
                            uid={rep.createdBy}
                            name={rep.createdByName}
                            prefixLabel="Auteur :"
                            size="xxs"
                            maxNameLength={18}
                            className="text-slate-700 dark:text-slate-200"
                          />
                          <span className="shrink-0">({rep.authorFunction || rep.createdByRole})</span>
                        </span>
                        <span>•</span>
                        <span>Agence : <strong className="text-slate-600 dark:text-slate-300">{rep.agencyName}</strong></span>
                        <span>•</span>
                        <span>Date : {new Date(rep.createdAt).toLocaleDateString('fr-FR')}</span>
                        {rep.activities && rep.activities.length > 0 && (
                          <>
                            <span>•</span>
                            <span>{rep.activities.length} activité(s)</span>
                          </>
                        )}
                      </div>

                      {/* Motif de retour si le rapport a été renvoyé */}
                      {rep.status === 'retourne' && rep.returnHistory && rep.returnHistory.length > 0 && (
                        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 p-2 text-xs text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-900/60 flex flex-wrap items-center gap-1.5">
                          <span className="font-bold">Instructions du responsable</span>
                          <ActorBadge
                            uid={rep.returnHistory[rep.returnHistory.length - 1].returnedByUid}
                            name={rep.returnHistory[rep.returnHistory.length - 1].returnedByName}
                            size="xxs"
                            maxNameLength={16}
                          />
                          <span>: {rep.returnHistory[rep.returnHistory.length - 1].reason}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
                      <button
                        type="button"
                        onClick={() => setSelectedReport(rep)}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition"
                      >
                        Consulter
                      </button>

                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => handleEditReport(rep)}
                          className="rounded-lg bg-slate-900 dark:bg-white px-3 py-1.5 text-xs font-bold text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 transition"
                        >
                          {rep.status === 'retourne' ? 'Corriger' : 'Modifier'}
                        </button>
                      )}

                      {canReview && (rep.status === 'soumis' || rep.status === 'recu' || rep.status === 'en_examen') && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleApprove(rep)}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 transition"
                          >
                            Valider
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenReturnModal(rep)}
                            className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-500 transition"
                          >
                            Retourner
                          </button>
                        </>
                      )}

                      {isMine && rep.status === 'brouillon' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteDraft(rep)}
                          className="rounded-lg border border-red-200 dark:border-red-900/60 p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition"
                          title="Supprimer ce brouillon"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VUE DÉTAILLÉE & IMPRESSION PDF OFFICIELLE DU RAPPORT */}
      {selectedReport && !showEditor && (
        <div className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 sm:p-7 shadow-lg space-y-6">
          <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
            <button
              type="button"
              onClick={() => setSelectedReport(null)}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Retour à la liste des rapports</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const { filename } = await exportOfficialReportPdf(selectedReport, { user });
                    setFeedback(`Rapport PDF téléchargé : ${filename}`);
                    setTimeout(() => setFeedback(null), 4000);
                  } catch (err) {
                    setErrorMsg(
                      err instanceof Error ? err.message : 'Erreur lors de la génération du PDF.'
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 transition"
              >
                <Download className="h-4 w-4" />
                <span>Télécharger PDF</span>
              </button>
              <button
                type="button"
                onClick={() => auditPdfExport(selectedReport, user!)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-white px-4 py-2 text-xs font-bold text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 transition"
              >
                <Printer className="h-4 w-4" />
                <span>Imprimer</span>
              </button>

              {canPerformReportAction('reports.edit_own', user, selectedReport) && (
                <button
                  type="button"
                  onClick={() => handleEditReport(selectedReport)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition"
                >
                  Modifier ce rapport
                </button>
              )}
            </div>
          </div>

          {/* En-tête officiel du document */}
          <div className="border-b-2 border-slate-900 dark:border-slate-700 pb-4 space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-3">
                <OfficialLogo size="lg" />
                <div>
                  <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                    ETS AMANI — RAPPORT OFFICIEL
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    Système Intégré de Supervision Financière & Opérationnelle
                  </p>
                </div>
              </div>
              <div className="sm:text-right">
                <span className="font-mono text-sm font-black tabular-nums text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 px-3 py-1 rounded-lg">
                  {selectedReport.reference}
                </span>
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-400">
                  Statut : {REPORT_STATUS_LABELS[selectedReport.status]}
                </p>
              </div>
            </div>
          </div>

          {/* Fiche signalétique du rapport */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 p-4 text-xs">
            <div>
              <span className="text-slate-400 dark:text-slate-500">Intitulé : </span>
              <span className="font-bold text-slate-900 dark:text-white">{selectedReport.title}</span>
            </div>
            <div>
              <span className="text-slate-400 dark:text-slate-500">Type de rapport : </span>
              <span className="font-bold text-slate-900 dark:text-white">{REPORT_TYPE_LABELS[selectedReport.type]}</span>
            </div>
            <div>
              <span className="text-slate-400 dark:text-slate-500">Agence de rattachement : </span>
              <span className="font-bold text-slate-900 dark:text-white">{selectedReport.agencyName}</span>
            </div>
            <div>
              <span className="text-slate-400 dark:text-slate-500">Période concernée : </span>
              <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                Du {new Date(selectedReport.startDate).toLocaleDateString('fr-FR')} au {new Date(selectedReport.endDate).toLocaleDateString('fr-FR')}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-400 dark:text-slate-500">Auteur certifié : </span>
              <ActorBadge
                uid={selectedReport.createdBy}
                name={selectedReport.createdByName}
                size="xs"
                maxNameLength={20}
                className="text-slate-900 dark:text-white"
              />
              <span className="text-slate-500 dark:text-slate-400">
                ({selectedReport.authorFunction || selectedReport.createdByRole})
              </span>
            </div>
            <div>
              <span className="text-slate-400 dark:text-slate-500">Horodatage de création : </span>
              <span className="font-bold text-slate-900 dark:text-white tabular-nums">{new Date(selectedReport.createdAt).toLocaleString('fr-FR')}</span>
            </div>
          </div>

          {/* Résumé exécutif */}
          {selectedReport.executiveSummary && (
            <div className="space-y-1">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">Résumé Exécutif</h4>
              <p className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40 p-3 text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                {selectedReport.executiveSummary}
              </p>
            </div>
          )}

          {/* Volet Métier Adaptatif & Déclarations Spécifiques */}
          {selectedReport.categoryData && (
            <ReportAdaptiveCategoryView data={selectedReport.categoryData} />
          )}

          {/* Activités réalisées */}
          {selectedReport.activities && selectedReport.activities.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">Activités Réalisées</h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                {selectedReport.activities.map((act) => (
                  <div key={act.id} className="p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">{act.title}</span>
                      <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:text-slate-300 shrink-0">
                        {act.status}
                      </span>
                    </div>
                    {act.description && <p className="text-slate-600 dark:text-slate-400">{act.description}</p>}
                    {act.result && <p className="text-emerald-700 dark:text-emerald-400 font-semibold">Résultat : {act.result}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Données de Billetage lié */}
          {selectedReport.linkedBilletageRef && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 p-3 text-xs border border-amber-200 dark:border-amber-900/60 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-bold text-amber-950 dark:text-amber-200">Billetage de Caisse Certifié Associé : </span>
                <span className="font-mono text-amber-900 dark:text-amber-300 font-bold tabular-nums">{selectedReport.linkedBilletageRef}</span>
              </div>
              {selectedReport.linkedBilletageAmount !== undefined && (
                <span className="font-mono font-bold tabular-nums text-emerald-800 dark:text-emerald-300">
                  Montant : {selectedReport.linkedBilletageAmount?.toLocaleString('fr-FR')} {selectedReport.linkedBilletageCurrency}
                </span>
              )}
            </div>
          )}

          {/* Attestation officielle */}
          <div className="border-t border-slate-200 dark:border-slate-800 pt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between text-xs text-slate-500 dark:text-slate-400">
            <div>
              <p className="font-semibold text-slate-800 dark:text-slate-200">Attestation d'exactitude :</p>
              <p>« Je certifie que les informations contenues dans ce rapport sont exactes selon les informations dont je dispose. »</p>
            </div>
            <div className="mt-2 sm:mt-0 sm:text-right flex flex-col sm:items-end gap-0.5">
              <ActorBadge
                uid={selectedReport.createdBy}
                name={selectedReport.createdByName}
                size="xs"
                maxNameLength={22}
                className="text-slate-900 dark:text-white"
              />
              <p className="text-[10px] text-slate-400 dark:text-slate-500">Signataire certifié localement</p>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE RETOUR POUR CORRECTION */}
      {showReturnModal && returnTargetReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Retourner le rapport pour correction
              </h3>
              <button
                type="button"
                onClick={() => setShowReturnModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              Rapport : <strong className="text-slate-800 dark:text-slate-200 tabular-nums">{returnTargetReport.reference}</strong> (« {returnTargetReport.title} »)
            </p>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Motif principal du retour *
              </label>
              <input
                type="text"
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="Ex: Écart de caisse non justifié, pièces justificatives manquantes..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Instructions détaillées et actions attendues
              </label>
              <textarea
                rows={3}
                value={returnNotes}
                onChange={(e) => setReturnNotes(e.target.value)}
                placeholder="Indiquez clairement à l'agent les corrections requises avant la resoumission..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowReturnModal(false)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={isReturning}
                onClick={handleConfirmReturn}
                className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-amber-500 disabled:opacity-50"
              >
                {isReturning ? 'Transmission...' : 'Confirmer le retour à l\'agent'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE CONSOLIDATION D'AGENCE */}
      {showConsolidateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Générer la Synthèse Consolidée de l'Agence
              </h3>
              <button
                type="button"
                onClick={() => setShowConsolidateModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              Agrège automatiquement l'ensemble des rapports individuels validés ou soumis de votre agence sans modifier les rapports sources.
            </p>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Titre officiel de la synthèse *
              </label>
              <input
                type="text"
                value={consolidationTitle}
                onChange={(e) => setConsolidationTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <RadioGroupWithOther
                name="consolidation-period-choice"
                label="Période de consolidation"
                mode="enum"
                value={consolidationPeriod}
                options={[
                  { value: 'aujourd_hui', label: "Aujourd'hui" },
                  { value: '7_jours', label: '7 derniers jours' },
                  { value: '30_jours', label: '30 derniers jours (Mois)' },
                ]}
                onChange={(val) =>
                  setConsolidationPeriod(val as 'aujourd_hui' | '7_jours' | '30_jours')
                }
                customActive={customConsolidationPeriodActive}
                onCustomActiveChange={setCustomConsolidationPeriodActive}
                customValue={customConsolidationPeriodText}
                onCustomValueChange={setCustomConsolidationPeriodText}
                otherLabel="Autre (+)"
                otherPlaceholder="Ex: Bilan de fin de quinzaine, Inventaire mensuel..."
                columnsClassName="grid grid-cols-1 sm:grid-cols-2 gap-2"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowConsolidateModal(false)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={isConsolidating}
                onClick={handleConsolidateAgency}
                className="rounded-lg bg-blue-900 dark:bg-blue-700 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-blue-800 dark:hover:bg-blue-600 disabled:opacity-50"
              >
                {isConsolidating ? 'Consolidation en cours...' : 'Générer la Synthèse d\'Agence'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
