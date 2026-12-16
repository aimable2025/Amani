import React from 'react';
import {
  ArrowLeftRight,
  Briefcase,
  Building2,
  Calculator,
  CheckCircle2,
  Coins,
  Layers,
  MapPin,
  Plus,
  Scale,
  Smartphone,
  Users,
} from 'lucide-react';
import type { AgentCategorySpecificData, AgentReportCategory } from '../../../types/report';
import { CheckboxOtherOption } from '../../../components/common/FormChoiceControls';
import {
  isCategoryFieldVisibleForContext,
  type ReportFormConfiguration,
} from '../../../config/reportFormConfig';

export interface CategoryFormProps {
  category: AgentReportCategory;
  onCategoryChange: (cat: AgentReportCategory) => void;
  data: AgentCategorySpecificData;
  onChange: (updater: (prev: AgentCategorySpecificData) => AgentCategorySpecificData) => void;
  readOnly?: boolean;
  formConfig?: ReportFormConfiguration;
  formMode?: 'guide' | 'personnalise';
}

export const CATEGORY_OPTIONS: Array<{
  id: AgentReportCategory;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}> = [
  {
    id: 'guichetier',
    label: 'Guichetier',
    icon: Users,
    description: 'Accueil, retraits, versements et exécution au guichet',
  },
  {
    id: 'caisse',
    label: 'Caissier',
    icon: Coins,
    description: 'Tenue de caisse, flux USD/CDF et clôture de coffre',
  },
  {
    id: 'comptable',
    label: 'Agent Comptable',
    icon: Calculator,
    description: 'Rapprochements, pointage des écritures et pièces',
  },
  {
    id: 'agent_change',
    label: 'Agent de Change',
    icon: ArrowLeftRight,
    description: 'Opérations de change, volumes par devise et écarts',
  },
  {
    id: 'agent_virtuel',
    label: 'Agent Virtuel',
    icon: Smartphone,
    description: 'Flotte SMS, Mobile Money et opérations distantes',
  },
  {
    id: 'agent_terrain',
    label: 'Agent de Terrain',
    icon: MapPin,
    description: 'Missions extérieures, supervision et logistique',
  },
  {
    id: 'polyvalent',
    label: 'Agent Polyvalent',
    icon: Layers,
    description: 'Multi-activités combinées sans double comptage',
  },
];

export default function ReportAdaptiveCategoryForm({
  category,
  onCategoryChange,
  data,
  onChange,
  readOnly = false,
  formConfig,
  formMode = 'guide',
}: CategoryFormProps) {
  const [showAllCategoryFields, setShowAllCategoryFields] = React.useState(false);
  const activeServices = data.activeSelectedCategories || ['guichetier', 'caisse'];

  const isFieldVisible = (fieldKey: keyof AgentCategorySpecificData): boolean => {
    if (showAllCategoryFields || formMode === 'personnalise' || !formConfig) return true;
    return isCategoryFieldVisibleForContext(
      formConfig,
      fieldKey,
      category,
      activeServices,
      formMode
    );
  };

  const toggleMultiService = (serviceId: string) => {
    if (readOnly) return;
    onChange((prev) => {
      const current = prev.activeSelectedCategories || ['guichetier', 'caisse'];
      const next = current.includes(serviceId)
        ? current.filter((s) => s !== serviceId)
        : [...current, serviceId];
      return { ...prev, activeSelectedCategories: next.length > 0 ? next : [serviceId] };
    });
  };

  const updateField = <K extends keyof AgentCategorySpecificData>(
    key: K,
    value: AgentCategorySpecificData[K]
  ) => {
    if (readOnly) return;
    onChange((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div className="space-y-4">
      {/* Badge et contrôle de la configuration centralisée */}
      {formConfig && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 shadow-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-md px-2.5 py-1 text-xs font-bold border ${formConfig.badge.bgColor} ${formConfig.badge.textColor} ${formConfig.badge.borderColor}`}
            >
              {formConfig.badge.text}
            </span>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Champs filtrés selon votre profil : <strong className="text-slate-900 dark:text-white">{formConfig.label}</strong>
            </p>
          </div>
          {formMode === 'guide' && (
            <button
              type="button"
              onClick={() => setShowAllCategoryFields((v) => !v)}
              className="text-xs font-semibold text-amber-700 dark:text-amber-500 hover:underline"
            >
              {showAllCategoryFields ? 'Restreindre aux champs essentiels' : 'Afficher tous les champs du volet'}
            </button>
          )}
        </div>
      )}
      {/* Sélecteur de profil métier adaptatif */}
      {!readOnly && (
        <div className="space-y-2">
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
            Profil Métier du Rapporteur (Formulaire Adaptatif)
          </label>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            {CATEGORY_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const isSelected = category === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onCategoryChange(opt.id)}
                  className={`flex min-h-[44px] sm:min-h-0 flex-col items-center justify-center gap-1.5 rounded-xl border p-2.5 text-center transition ${
                    isSelected
                      ? 'border-emerald-600 dark:border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/50 text-emerald-950 dark:text-emerald-200 font-black shadow-xs ring-2 ring-emerald-500/20'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${isSelected ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}`} />
                  <span className="text-[11px] leading-tight">{opt.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => onCategoryChange('autre')}
              className={`flex min-h-[44px] sm:min-h-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed p-2.5 text-center transition ${
                category === 'autre'
                  ? 'border-[#C58B39] bg-amber-50/80 dark:bg-amber-950/40 text-amber-950 dark:text-amber-200 font-black shadow-xs ring-2 ring-[#C58B39]/25'
                  : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Plus className={`h-4 w-4 ${category === 'autre' ? 'text-[#C58B39]' : 'text-slate-500'}`} />
              <span className="text-[11px] leading-tight">Autre (+)</span>
            </button>
          </div>
        </div>
      )}

      {/* Mode Autre : Profil ou volet personnalisé libre */}
      {category === 'autre' && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/30 p-3.5 space-y-3">
          <div className="flex items-center gap-2">
            <Briefcase className="h-4 w-4 text-amber-700 dark:text-amber-400" />
            <span className="text-xs font-bold text-amber-950 dark:text-amber-200">
              Autre Profil / Activité Spécifique (Saisie libre)
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Intitulé du rôle / poste exercé *
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={data.customCategoryLabel ?? ''}
                onChange={(e) => updateField('customCategoryLabel', e.target.value)}
                placeholder="Ex: Chauffeur convoyeur, Chargé conformité, Agent d'accueil..."
                className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Détails et constats du volet personnalisé
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={data.customCategoryNotes ?? ''}
                onChange={(e) => updateField('customCategoryNotes', e.target.value)}
                placeholder="Ex: Missions spécifiques accomplies, kilomètres parcourus, observations..."
                className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:border-emerald-600"
              />
            </div>
          </div>
        </div>
      )}

      {/* Mode Polyvalent : Sélecteur des services réellement exercés pendant la période */}
      {category === 'polyvalent' && (
        <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/40 p-3 space-y-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-blue-700 dark:text-blue-400" />
            <span className="text-xs font-bold text-blue-950 dark:text-blue-200">
              Agent Polyvalent — Cochez les activités réellement exercées sur la période :
            </span>
          </div>
          <p className="text-[11px] text-blue-800 dark:text-blue-300">
            Le formulaire affiche dynamiquement les sections correspondantes. Chaque activité conserve ses propres totaux pour éviter tout double comptage.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            {CATEGORY_OPTIONS.filter((o) => o.id !== 'polyvalent').map((opt) => {
              const isChecked = activeServices.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={readOnly}
                  onClick={() => toggleMultiService(opt.id)}
                  className={`inline-flex min-h-[38px] sm:min-h-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                    isChecked
                      ? 'bg-blue-900 dark:bg-blue-700 text-white shadow-xs'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <CheckCircle2 className={`h-3.5 w-3.5 ${isChecked ? 'text-blue-300' : 'text-slate-300 dark:text-slate-600'}`} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <CheckboxOtherOption
            checked={data.otherPolyvalentActivity !== undefined}
            disabled={readOnly}
            onToggle={(checked) => {
              if (readOnly) return;
              onChange((prev) => ({
                ...prev,
                otherPolyvalentActivity: checked ? (prev.otherPolyvalentActivity ?? '') : undefined,
              }));
            }}
            customValue={data.otherPolyvalentActivity ?? ''}
            onCustomValueChange={(val) => updateField('otherPolyvalentActivity', val)}
            label="Autre (+) activité exercée"
            description="Cochez pour déclarer un autre service ou tâche hors liste ci-dessus."
            placeholder="Ex: Logistique / Convoyage fonds / Accueil VIP..."
          />
        </div>
      )}

      {/* 1. SECTION GUICHETIER */}
      {(category === 'guichetier' || (category === 'polyvalent' && activeServices.includes('guichetier'))) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3 shadow-2xs">
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
            <Users className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h5 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wide">
              Volet Guichetier — Accueil & Opérations Clientèle
            </h5>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
            {isFieldVisible('tellerOperationsCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Opérations traitées
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.tellerOperationsCount ?? 0}
                  onChange={(e) => updateField('tellerOperationsCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('clientsServedCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Clients servis
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.clientsServedCount ?? 0}
                  onChange={(e) => updateField('clientsServedCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-emerald-800 dark:text-emerald-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('pendingTransactionsCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Opérations en attente
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.pendingTransactionsCount ?? 0}
                  onChange={(e) => updateField('pendingTransactionsCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-amber-700 dark:text-amber-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('cancelledOrRejectedCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Annulées / Rejetées
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.cancelledOrRejectedCount ?? 0}
                  onChange={(e) => updateField('cancelledOrRejectedCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-red-600 dark:text-red-400 tabular-nums outline-none"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1 text-xs">
            {isFieldVisible('tellerAnomaliesNotes') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Anomalies de guichet constatées
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.tellerAnomaliesNotes ?? ''}
                  onChange={(e) => updateField('tellerAnomaliesNotes', e.target.value)}
                  placeholder="Ex: Refus pour signature non conforme, pièce expirée..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
            {isFieldVisible('technicalDifficultiesNotes') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Difficultés techniques & observations guichet
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.technicalDifficultiesNotes ?? ''}
                  onChange={(e) => updateField('technicalDifficultiesNotes', e.target.value)}
                  placeholder="Ex: Ralentissement liaison, imprimante thermique..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. SECTION CAISSIER */}
      {(category === 'caisse' || (category === 'polyvalent' && activeServices.includes('caisse'))) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3 shadow-2xs">
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
            <Coins className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <h5 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wide">
              Volet Caissier — Caisse, Recettes & Décaissements Distincts USD / CDF
            </h5>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            {isFieldVisible('cashRegisterIdentifier') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Caisse concernée / N° Guichet
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.cashRegisterIdentifier ?? ''}
                  onChange={(e) => updateField('cashRegisterIdentifier', e.target.value)}
                  placeholder="Ex: Caisse Principale 1"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
            {isFieldVisible('cashOperationsCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Opérations de caisse traitées
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.cashOperationsCount ?? 0}
                  onChange={(e) => updateField('cashOperationsCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('cashDiscrepancyReason') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Écarts constatés & justification
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.cashDiscrepancyReason ?? ''}
                  onChange={(e) => updateField('cashDiscrepancyReason', e.target.value)}
                  placeholder="Ex: Caisse équilibrée ou écart justifié par billet usé..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
          </div>

          {/* Ventilation stricte par devise sans mélange */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 rounded-xl bg-slate-50 dark:bg-slate-950/50 p-2.5 border border-slate-200 dark:border-slate-800">
            {isFieldVisible('authorizedReceiptsUSD') && (
              <div>
                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase">Recettes USD</span>
                <input
                  type="number"
                  step="0.01"
                  disabled={readOnly}
                  value={data.authorizedReceiptsUSD ?? 0}
                  onChange={(e) => updateField('authorizedReceiptsUSD', Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('authorizedDisbursementsUSD') && (
              <div>
                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase">Décaissements USD</span>
                <input
                  type="number"
                  step="0.01"
                  disabled={readOnly}
                  value={data.authorizedDisbursementsUSD ?? 0}
                  onChange={(e) => updateField('authorizedDisbursementsUSD', Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-xs font-bold text-rose-700 dark:text-rose-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('authorizedReceiptsCDF') && (
              <div>
                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase">Recettes CDF</span>
                <input
                  type="number"
                  step="100"
                  disabled={readOnly}
                  value={data.authorizedReceiptsCDF ?? 0}
                  onChange={(e) => updateField('authorizedReceiptsCDF', Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-xs font-bold text-blue-700 dark:text-blue-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('authorizedDisbursementsCDF') && (
              <div>
                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase">Décaissements CDF</span>
                <input
                  type="number"
                  step="100"
                  disabled={readOnly}
                  value={data.authorizedDisbursementsCDF ?? 0}
                  onChange={(e) => updateField('authorizedDisbursementsCDF', Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-xs font-bold text-rose-700 dark:text-rose-400 tabular-nums outline-none"
                />
              </div>
            )}
          </div>

          {isFieldVisible('cashIncidentsNotes') && (
            <div className="text-xs">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                Incidents ou remarques de caisse
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={data.cashIncidentsNotes ?? ''}
                onChange={(e) => updateField('cashIncidentsNotes', e.target.value)}
                placeholder="Ex: Faux billet intercepté, besoin en petites coupures..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
              />
            </div>
          )}
        </div>
      )}

      {/* 3. SECTION COMPTABLE */}
      {(category === 'comptable' || (category === 'polyvalent' && activeServices.includes('comptable'))) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3 shadow-2xs">
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
            <Calculator className="h-4 w-4 text-purple-600 dark:text-purple-400" />
            <h5 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wide">
              Volet Comptable — Écritures, Rapprochements & Justificatifs
            </h5>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 text-xs">
            {isFieldVisible('accountingPeriodName') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Période comptable
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.accountingPeriodName ?? ''}
                  onChange={(e) => updateField('accountingPeriodName', e.target.value)}
                  placeholder="Ex: Clôture Mars 2026"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
            {isFieldVisible('filesProcessedCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Dossiers comptables traités
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.filesProcessedCount ?? 0}
                  onChange={(e) => updateField('filesProcessedCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('operationsBookedCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Opérations comptabilisées
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.operationsBookedCount ?? 0}
                  onChange={(e) => updateField('operationsBookedCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-purple-800 dark:text-purple-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('reconciliationsDoneCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Rapprochements effectués
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.reconciliationsDoneCount ?? 0}
                  onChange={(e) => updateField('reconciliationsDoneCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-emerald-800 dark:text-emerald-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('discrepanciesCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Écarts constatés
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.discrepanciesCount ?? 0}
                  onChange={(e) => updateField('discrepanciesCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-amber-700 dark:text-amber-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('missingReceiptsCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Pièces justificatives manquantes
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.missingReceiptsCount ?? 0}
                  onChange={(e) => updateField('missingReceiptsCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-red-600 dark:text-red-400 tabular-nums outline-none"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1 text-xs">
            {isFieldVisible('accountingCorrectiveActions') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Actions correctives entreprises
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.accountingCorrectiveActions ?? ''}
                  onChange={(e) => updateField('accountingCorrectiveActions', e.target.value)}
                  placeholder="Ex: Régularisation d'écriture, relance caissier..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
            {isFieldVisible('accountingObservations') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Observations & Recommandations comptables
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.accountingObservations ?? ''}
                  onChange={(e) => updateField('accountingObservations', e.target.value)}
                  placeholder="Ex: Recommandation d'archivage physique des bordereaux..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. SECTION AGENT DE CHANGE */}
      {(category === 'agent_change' || (category === 'polyvalent' && activeServices.includes('agent_change'))) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3 shadow-2xs">
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
            <ArrowLeftRight className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h5 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wide">
              Volet Agent de Change — Devises & Volumes Négociés (Zéro Amalgame)
            </h5>
          </div>

          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 p-2 text-[11px] text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-900/60">
            <strong>Règle de traçabilité stricte :</strong> Les volumes USD et CDF ne sont jamais additionnés dans un même total sans conversion officielle traçable.
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
            {isFieldVisible('exchangeOperationsCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Nombre de changes traités
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.exchangeOperationsCount ?? 0}
                  onChange={(e) => updateField('exchangeOperationsCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('exchangeVolumeUSD') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Volume Total USD Traité
                </label>
                <input
                  type="number"
                  step="0.01"
                  disabled={readOnly}
                  value={data.exchangeVolumeUSD ?? 0}
                  onChange={(e) => updateField('exchangeVolumeUSD', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('exchangeVolumeCDF') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Volume Total CDF Traité
                </label>
                <input
                  type="number"
                  step="1000"
                  disabled={readOnly}
                  value={data.exchangeVolumeCDF ?? 0}
                  onChange={(e) => updateField('exchangeVolumeCDF', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-blue-700 dark:text-blue-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('pendingExchangeOpsCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Opérations en attente
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.pendingExchangeOpsCount ?? 0}
                  onChange={(e) => updateField('pendingExchangeOpsCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-amber-700 dark:text-amber-400 tabular-nums outline-none"
                />
              </div>
            )}
          </div>

          {isFieldVisible('exchangeAnomaliesNotes') && (
            <div className="text-xs">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                Écarts de taux, anomalies ou observations change
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={data.exchangeAnomaliesNotes ?? ''}
                onChange={(e) => updateField('exchangeAnomaliesNotes', e.target.value)}
                placeholder="Ex: Variation de taux de clôture, liquidités suffisantes..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
              />
            </div>
          )}
        </div>
      )}

      {/* 5. SECTION AGENT VIRTUEL */}
      {(category === 'agent_virtuel' || (category === 'polyvalent' && activeServices.includes('agent_virtuel'))) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3 shadow-2xs">
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
            <Smartphone className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <h5 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wide">
              Volet Agent Virtuel — SMS, Flotte & Opérations Distantes
            </h5>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs">
            {isFieldVisible('virtualOperationsCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Opérations virtuelles
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.virtualOperationsCount ?? 0}
                  onChange={(e) => updateField('virtualOperationsCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-cyan-800 dark:text-cyan-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('requestsReceivedCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Demandes reçues
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.requestsReceivedCount ?? 0}
                  onChange={(e) => updateField('requestsReceivedCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('requestsResolvedCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Demandes résolues
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.requestsResolvedCount ?? 0}
                  onChange={(e) => updateField('requestsResolvedCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('pendingVirtualFilesCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Dossiers en attente
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.pendingVirtualFilesCount ?? 0}
                  onChange={(e) => updateField('pendingVirtualFilesCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-amber-700 dark:text-amber-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('technicalIncidentsCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Incidents techniques
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.technicalIncidentsCount ?? 0}
                  onChange={(e) => updateField('technicalIncidentsCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-amber-700 dark:text-amber-400 tabular-nums outline-none"
                />
              </div>
            )}
            {isFieldVisible('connectionIssuesCount') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Coupures de connexion
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={readOnly}
                  value={data.connectionIssuesCount ?? 0}
                  onChange={(e) => updateField('connectionIssuesCount', Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-bold text-rose-600 dark:text-rose-400 tabular-nums outline-none"
                />
              </div>
            )}
          </div>

          {isFieldVisible('virtualActionsTaken') && (
            <div className="text-xs">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                Incidents techniques & Actions entreprises
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={data.virtualActionsTaken ?? ''}
                onChange={(e) => updateField('virtualActionsTaken', e.target.value)}
                placeholder="Ex: Basculement vers modem secondaire, validation manuelle effectuée..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
              />
            </div>
          )}
        </div>
      )}

      {/* 6. SECTION AGENT DE TERRAIN */}
      {(category === 'agent_terrain' || (category === 'polyvalent' && activeServices.includes('agent_terrain'))) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3 shadow-2xs">
          <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
            <MapPin className="h-4 w-4 text-rose-600 dark:text-rose-400" />
            <h5 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wide">
              Volet Agent de Terrain & Missions Extérieures
            </h5>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            {isFieldVisible('assignedMissionTitle') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Mission attribuée
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.assignedMissionTitle ?? ''}
                  onChange={(e) => updateField('assignedMissionTitle', e.target.value)}
                  placeholder="Ex: Approvisionnement point de vente..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
            {isFieldVisible('missionObjective') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Objectif de mission
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.missionObjective ?? ''}
                  onChange={(e) => updateField('missionObjective', e.target.value)}
                  placeholder="Ex: Livraison sécurisée des fonds"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
            {isFieldVisible('interventionLocation') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Lieu d'intervention
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.interventionLocation ?? ''}
                  onChange={(e) => updateField('interventionLocation', e.target.value)}
                  placeholder="Ex: Succursale Sud, Ville..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1 text-xs">
            {isFieldVisible('fieldActivitiesCompleted') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Activités réalisées sur le terrain
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.fieldActivitiesCompleted ?? ''}
                  onChange={(e) => updateField('fieldActivitiesCompleted', e.target.value)}
                  placeholder="Ex: Remise contradictoire avec signature du bordereau..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
            {isFieldVisible('fieldResultsObtained') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Résultats obtenus
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.fieldResultsObtained ?? ''}
                  onChange={(e) => updateField('fieldResultsObtained', e.target.value)}
                  placeholder="Ex: Fonds livrés intégralement et accusé signé..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
            {isFieldVisible('fieldRecommendations') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Recommandations de sécurité / logistique
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.fieldRecommendations ?? ''}
                  onChange={(e) => updateField('fieldRecommendations', e.target.value)}
                  placeholder="Ex: Prévoir renfort d'escorte ou maintenance véhicule..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
            {isFieldVisible('fieldProofDocumentName') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  Référence justificatif / bordereau
                </label>
                <input
                  type="text"
                  disabled={readOnly}
                  value={data.fieldProofDocumentName ?? ''}
                  onChange={(e) => updateField('fieldProofDocumentName', e.target.value)}
                  placeholder="Ex: Bordereau #BR-2026-041 déposé au coffre"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Affichage en lecture seule (Consultation écran et Export PDF officiel)
 */
export function ReportAdaptiveCategoryView({ data }: { data?: AgentCategorySpecificData }) {
  if (!data) return null;

  const hasAnyData = Object.values(data).some((val) => val !== undefined && val !== null && val !== '');
  if (!hasAnyData) return null;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3 text-xs">
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <Briefcase className="h-4 w-4 text-slate-700 dark:text-slate-300" />
        <h4 className="font-bold text-slate-900 dark:text-white uppercase tracking-wide">
          Déclarations & Volet Métier Spécifique (Vérifié)
        </h4>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {data.cashRegisterIdentifier && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Caisse concernée</span>
            <span className="font-bold text-slate-900 dark:text-white">{data.cashRegisterIdentifier}</span>
          </div>
        )}
        {data.cashOperationsCount !== undefined && data.cashOperationsCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Opérations Caisse</span>
            <span className="font-bold text-slate-900 dark:text-white tabular-nums">{data.cashOperationsCount}</span>
          </div>
        )}
        {data.tellerOperationsCount !== undefined && data.tellerOperationsCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Opérations Guichet</span>
            <span className="font-bold text-slate-900 dark:text-white tabular-nums">{data.tellerOperationsCount}</span>
          </div>
        )}
        {data.clientsServedCount !== undefined && data.clientsServedCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Clients servis</span>
            <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">{data.clientsServedCount}</span>
          </div>
        )}
        {data.pendingTransactionsCount !== undefined && data.pendingTransactionsCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Opérations en attente</span>
            <span className="font-bold text-amber-700 dark:text-amber-400 tabular-nums">{data.pendingTransactionsCount}</span>
          </div>
        )}
        {data.cancelledOrRejectedCount !== undefined && data.cancelledOrRejectedCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Annulées / Rejetées</span>
            <span className="font-bold text-red-600 dark:text-red-400 tabular-nums">{data.cancelledOrRejectedCount}</span>
          </div>
        )}
        {data.authorizedReceiptsUSD !== undefined && data.authorizedReceiptsUSD > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Recettes Caisse USD</span>
            <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">${data.authorizedReceiptsUSD.toLocaleString('fr-FR')}</span>
          </div>
        )}
        {data.authorizedDisbursementsUSD !== undefined && data.authorizedDisbursementsUSD > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Décaissements USD</span>
            <span className="font-bold text-rose-700 dark:text-rose-400 tabular-nums">${data.authorizedDisbursementsUSD.toLocaleString('fr-FR')}</span>
          </div>
        )}
        {data.authorizedReceiptsCDF !== undefined && data.authorizedReceiptsCDF > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Recettes Caisse CDF</span>
            <span className="font-bold text-blue-700 dark:text-blue-400 tabular-nums">{data.authorizedReceiptsCDF.toLocaleString('fr-FR')} CDF</span>
          </div>
        )}
        {data.authorizedDisbursementsCDF !== undefined && data.authorizedDisbursementsCDF > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Décaissements CDF</span>
            <span className="font-bold text-rose-700 dark:text-rose-400 tabular-nums">{data.authorizedDisbursementsCDF.toLocaleString('fr-FR')} CDF</span>
          </div>
        )}
        {data.virtualOperationsCount !== undefined && data.virtualOperationsCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Opérations Virtuelles</span>
            <span className="font-bold text-cyan-700 dark:text-cyan-400 tabular-nums">{data.virtualOperationsCount}</span>
          </div>
        )}
        {data.requestsResolvedCount !== undefined && data.requestsResolvedCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Demandes Virtuelles Résolues</span>
            <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {data.requestsResolvedCount}{data.requestsReceivedCount ? ` / ${data.requestsReceivedCount}` : ''}
            </span>
          </div>
        )}
        {data.exchangeOperationsCount !== undefined && data.exchangeOperationsCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Opérations de Change</span>
            <span className="font-bold text-slate-900 dark:text-white tabular-nums">{data.exchangeOperationsCount}</span>
          </div>
        )}
        {data.exchangeVolumeUSD !== undefined && data.exchangeVolumeUSD > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Volume Change USD</span>
            <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">${data.exchangeVolumeUSD.toLocaleString('fr-FR')}</span>
          </div>
        )}
        {data.exchangeVolumeCDF !== undefined && data.exchangeVolumeCDF > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Volume Change CDF</span>
            <span className="font-bold text-blue-700 dark:text-blue-400 tabular-nums">{data.exchangeVolumeCDF.toLocaleString('fr-FR')} CDF</span>
          </div>
        )}
        {data.accountingPeriodName && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Période Comptable</span>
            <span className="font-bold text-purple-800 dark:text-purple-400">{data.accountingPeriodName}</span>
          </div>
        )}
        {data.filesProcessedCount !== undefined && data.filesProcessedCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Dossiers Comptables</span>
            <span className="font-bold text-slate-900 dark:text-white tabular-nums">{data.filesProcessedCount}</span>
          </div>
        )}
        {data.operationsBookedCount !== undefined && data.operationsBookedCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Opérations Comptabilisées</span>
            <span className="font-bold text-purple-800 dark:text-purple-400 tabular-nums">{data.operationsBookedCount}</span>
          </div>
        )}
        {data.reconciliationsDoneCount !== undefined && data.reconciliationsDoneCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Rapprochements</span>
            <span className="font-bold text-purple-800 dark:text-purple-400 tabular-nums">{data.reconciliationsDoneCount}</span>
          </div>
        )}
        {data.discrepanciesCount !== undefined && data.discrepanciesCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Écarts Comptables</span>
            <span className="font-bold text-amber-700 dark:text-amber-400 tabular-nums">{data.discrepanciesCount}</span>
          </div>
        )}
        {data.missingReceiptsCount !== undefined && data.missingReceiptsCount > 0 && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Pièces Manquantes</span>
            <span className="font-bold text-red-600 dark:text-red-400 tabular-nums">{data.missingReceiptsCount}</span>
          </div>
        )}
        {data.assignedMissionTitle && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Mission Terrain</span>
            <span className="font-bold text-rose-800 dark:text-rose-400">{data.assignedMissionTitle}</span>
          </div>
        )}
        {data.interventionLocation && (
          <div className="rounded-lg bg-white dark:bg-slate-900 p-2.5 border border-slate-200 dark:border-slate-800">
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block">Lieu intervention</span>
            <span className="font-bold text-slate-900 dark:text-white">{data.interventionLocation}</span>
          </div>
        )}
      </div>

      {data.accountingCorrectiveActions && (
        <div className="rounded-lg bg-purple-50 dark:bg-purple-950/40 p-2.5 text-xs text-purple-950 dark:text-purple-200 border border-purple-200 dark:border-purple-900/60">
          <span className="font-bold">Actions correctives comptables : </span>
          <span>{data.accountingCorrectiveActions}</span>
        </div>
      )}

      {data.cashDiscrepancyReason && (
        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 p-2.5 text-xs text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-900/60">
          <span className="font-bold">Justification écarts de caisse : </span>
          <span>{data.cashDiscrepancyReason}</span>
        </div>
      )}

      {data.tellerAnomaliesNotes && (
        <div className="rounded-lg bg-slate-100 dark:bg-slate-800 p-2.5 text-xs text-slate-700 dark:text-slate-300">
          <span className="font-bold">Anomalies de guichet : </span>
          <span>{data.tellerAnomaliesNotes}</span>
        </div>
      )}

      {data.virtualActionsTaken && (
        <div className="rounded-lg bg-cyan-50 dark:bg-cyan-950/40 p-2.5 text-xs text-cyan-900 dark:text-cyan-200 border border-cyan-200 dark:border-cyan-900/60">
          <span className="font-bold">Actions flotte virtuelle : </span>
          <span>{data.virtualActionsTaken}</span>
        </div>
      )}

      {data.fieldResultsObtained && (
        <div className="rounded-lg bg-slate-100 dark:bg-slate-800 p-2.5 text-xs text-slate-700 dark:text-slate-300">
          <span className="font-bold">Résultats terrain : </span>
          <span>{data.fieldResultsObtained}</span>
        </div>
      )}

      {data.otherPolyvalentActivity && (
        <div className="rounded-lg bg-blue-50 dark:bg-blue-950/40 p-2.5 text-xs text-blue-900 dark:text-blue-200 border border-blue-200 dark:border-blue-900/60">
          <span className="font-bold">Autre activité exercée (Polyvalent) : </span>
          <span>{data.otherPolyvalentActivity}</span>
        </div>
      )}

      {(data.customCategoryLabel || data.customCategoryNotes) && (
        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 p-2.5 text-xs text-amber-950 dark:text-amber-200 border border-amber-200 dark:border-amber-900/60 space-y-0.5">
          {data.customCategoryLabel && (
            <div>
              <span className="font-bold">Profil personnalisé : </span>
              <span>{data.customCategoryLabel}</span>
            </div>
          )}
          {data.customCategoryNotes && (
            <div>
              <span className="font-bold">Précisions : </span>
              <span>{data.customCategoryNotes}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
