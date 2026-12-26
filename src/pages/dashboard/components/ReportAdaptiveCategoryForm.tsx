import React from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Briefcase,
  Calculator,
  CheckCircle2,
  Coins,
  Layers,
  MapPin,
  Plus,
  Smartphone,
  Users,
} from 'lucide-react';
import type { AgentCategorySpecificData, AgentReportCategory } from '../../../types/report';
import { CheckboxOtherOption } from '../../../components/common/FormChoiceControls';
import {
  getCategoryFormSchema,
  getResolvedCategoryFields,
  type ReportFieldTone,
  type ReportFormConfiguration,
  type ResolvedReportFieldConfig,
} from '../../../services/ReportConfigService';

export interface CategoryFormProps {
  category: AgentReportCategory;
  onCategoryChange: (cat: AgentReportCategory) => void;
  data: AgentCategorySpecificData;
  onChange: (updater: (prev: AgentCategorySpecificData) => AgentCategorySpecificData) => void;
  readOnly?: boolean;
  formConfig?: ReportFormConfiguration;
  formMode?: 'guide' | 'personnalise';
  fieldErrors?: Record<string, string>;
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

const CATEGORY_ICON_MAP: Record<AgentReportCategory, React.ComponentType<{ className?: string }>> = {
  guichetier: Users,
  caisse: Coins,
  comptable: Calculator,
  agent_change: ArrowLeftRight,
  agent_virtuel: Smartphone,
  agent_terrain: MapPin,
  polyvalent: Layers,
  autre: Briefcase,
};

const TONE_VALUE_CLASS: Record<ReportFieldTone, string> = {
  neutral: 'text-slate-900 dark:text-slate-100',
  emerald: 'text-emerald-700 dark:text-emerald-400',
  blue: 'text-blue-700 dark:text-blue-400',
  amber: 'text-amber-700 dark:text-amber-400',
  rose: 'text-rose-700 dark:text-rose-400',
  indigo: 'text-purple-800 dark:text-purple-400',
  cyan: 'text-cyan-800 dark:text-cyan-400',
};

const COL_SPAN_CLASS: Record<1 | 2 | 3 | 4, string> = {
  1: 'sm:col-span-1',
  2: 'sm:col-span-2',
  3: 'sm:col-span-3',
  4: 'sm:col-span-2 lg:col-span-4',
};

export default function ReportAdaptiveCategoryForm({
  category,
  onCategoryChange,
  data,
  onChange,
  readOnly = false,
  formConfig,
  formMode = 'guide',
  fieldErrors,
}: CategoryFormProps) {
  const [showAllCategoryFields, setShowAllCategoryFields] = React.useState(false);
  const [customCurrencyInput, setCustomCurrencyInput] = React.useState('');
  const [customCurrencyOpen, setCustomCurrencyOpen] = React.useState(false);

  const effectiveMode = showAllCategoryFields ? 'personnalise' : formMode;

  const resolvedFields = React.useMemo(
    () => getResolvedCategoryFields(category, data, effectiveMode, false),
    [category, data, effectiveMode]
  );

  // Regroupe les champs résolus par catégorie source (permet au profil polyvalent d'afficher
  // chaque activité sélectionnée dans son propre encadré clair sans doublon de champ).
  const groupedSections = React.useMemo(() => {
    const order: AgentReportCategory[] = [];
    const map = new Map<AgentReportCategory, ResolvedReportFieldConfig[]>();

    for (const field of resolvedFields) {
      const groupKey = field.sourceCategory;
      if (!map.has(groupKey)) {
        map.set(groupKey, []);
        order.push(groupKey);
      }
      map.get(groupKey)!.push(field);
    }

    return order.map((sourceCategory) => ({
      sourceCategory,
      schema: getCategoryFormSchema(sourceCategory),
      fields: map.get(sourceCategory)!,
    }));
  }, [resolvedFields]);

  const updateField = <K extends keyof AgentCategorySpecificData>(
    key: K,
    value: AgentCategorySpecificData[K]
  ) => {
    if (readOnly) return;
    onChange((prev) => ({ ...prev, [key]: value }));
  };

  const toggleMultiOption = (
    key: keyof AgentCategorySpecificData,
    optionValue: string,
    keepAtLeastOne: boolean
  ) => {
    if (readOnly) return;
    onChange((prev) => {
      const raw = prev[key];
      const current = Array.isArray(raw) ? raw : [];
      const next = current.includes(optionValue)
        ? current.filter((item) => item !== optionValue)
        : [...current, optionValue];
      return {
        ...prev,
        [key]: keepAtLeastOne && next.length === 0 ? [optionValue] : next,
      };
    });
  };

  const addCustomCurrency = () => {
    if (readOnly) return;
    const cleaned = customCurrencyInput.trim().toUpperCase();
    if (!cleaned) return;
    onChange((prev) => {
      const current = Array.isArray(prev.exchangeCurrencies)
        ? prev.exchangeCurrencies
        : ['USD', 'CDF'];
      if (current.includes(cleaned)) return prev;
      return { ...prev, exchangeCurrencies: [...current, cleaned] };
    });
    setCustomCurrencyInput('');
    setCustomCurrencyOpen(false);
  };

  const renderField = (field: ResolvedReportFieldConfig) => {
    const fieldId = `report-field-${field.key}`;
    const errorText = fieldErrors?.[field.key];
    const colSpan = COL_SPAN_CLASS[field.colSpan ?? 1];
    const toneClass = TONE_VALUE_CLASS[field.tone ?? 'neutral'];
    const isDisabled = readOnly || field.readOnly;
    const borderClass = errorText
      ? 'border-red-400 dark:border-red-500 ring-1 ring-red-400/40'
      : 'border-slate-300 dark:border-slate-700 focus:border-emerald-600';

    const labelNode = (
      <label
        htmlFor={fieldId}
        className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1"
      >
        {field.label}
        {field.currency ? (
          <span className="ml-1 rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.5 text-[9px] font-black uppercase text-slate-600 dark:text-slate-300">
            {field.currency}
          </span>
        ) : null}
        {field.required && <span className="ml-1 text-red-600 dark:text-red-400">*</span>}
      </label>
    );

    const helperOrErrorNode = (
      <>
        {errorText ? (
          <p className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-red-600 dark:text-red-400">
            <AlertCircle className="h-3 w-3 shrink-0" />
            <span>{errorText}</span>
          </p>
        ) : field.helperText ? (
          <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
            {field.helperText}
          </p>
        ) : null}
      </>
    );

    // Cas spécifique : multiselect piloté par le schéma JSON
    if (field.type === 'multiselect') {
      const selectedValues = Array.isArray(data[field.key])
        ? (data[field.key] as string[])
        : [];
      const optionValues = (field.options || []).map((o) => o.value);
      const customExtras = selectedValues.filter((val) => !optionValues.includes(val));

      return (
        <div key={field.key} className={`col-span-full ${colSpan} space-y-2`}>
          {labelNode}
          <div className="flex flex-wrap gap-2">
            {(field.options || []).map((opt) => {
              const isChecked = selectedValues.includes(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={isDisabled}
                  onClick={() =>
                    toggleMultiOption(
                      field.key,
                      opt.value,
                      field.key === 'activeSelectedCategories'
                    )
                  }
                  className={`inline-flex min-h-[38px] sm:min-h-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                    isChecked
                      ? field.key === 'activeSelectedCategories'
                        ? 'bg-blue-900 dark:bg-blue-700 text-white shadow-xs'
                        : 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <CheckCircle2
                    className={`h-3.5 w-3.5 ${
                      isChecked ? 'text-white/90' : 'text-slate-300 dark:text-slate-600'
                    }`}
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}

            {customExtras.map((extra) => (
              <button
                key={extra}
                type="button"
                disabled={isDisabled}
                onClick={() => toggleMultiOption(field.key, extra, false)}
                className="inline-flex min-h-[38px] sm:min-h-0 items-center gap-1.5 rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-bold text-white shadow-xs"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-white/90" />
                <span>{extra}</span>
              </button>
            ))}

            {field.allowOther && field.key === 'exchangeCurrencies' && !isDisabled && (
              <button
                type="button"
                onClick={() => setCustomCurrencyOpen((v) => !v)}
                className="inline-flex min-h-[38px] sm:min-h-0 items-center gap-1 rounded-lg border border-dashed border-slate-400 dark:border-slate-600 px-2.5 py-1 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Autre devise</span>
              </button>
            )}
          </div>

          {field.allowOther && field.key === 'exchangeCurrencies' && customCurrencyOpen && !isDisabled && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="text"
                value={customCurrencyInput}
                onChange={(e) => setCustomCurrencyInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomCurrency();
                  }
                }}
                placeholder="Ex: EUR, KES, UGX..."
                className="min-h-[38px] sm:min-h-0 w-40 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold uppercase text-slate-900 dark:text-slate-100 outline-none"
              />
              <button
                type="button"
                onClick={addCustomCurrency}
                className="min-h-[38px] sm:min-h-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
              >
                Ajouter
              </button>
            </div>
          )}

          {field.allowOther && field.key === 'activeSelectedCategories' && (
            <CheckboxOtherOption
              checked={data.otherPolyvalentActivity !== undefined}
              disabled={isDisabled}
              onToggle={(checked) => {
                if (isDisabled) return;
                onChange((prev) => ({
                  ...prev,
                  otherPolyvalentActivity: checked
                    ? (prev.otherPolyvalentActivity ?? '')
                    : undefined,
                }));
              }}
              customValue={data.otherPolyvalentActivity ?? ''}
              onCustomValueChange={(val) => updateField('otherPolyvalentActivity', val)}
              label="Autre (+) activité exercée"
              description="Cochez pour déclarer un autre service ou tâche hors liste ci-dessus."
              placeholder="Ex: Logistique / Convoyage fonds / Accueil VIP..."
            />
          )}

          {helperOrErrorNode}
        </div>
      );
    }

    // Ne pas dupliquer le champ otherPolyvalentActivity si le sélecteur polyvalent l'affiche déjà
    if (
      field.key === 'otherPolyvalentActivity' &&
      category === 'polyvalent' &&
      data.otherPolyvalentActivity !== undefined
    ) {
      return null;
    }

    if (field.type === 'checkbox') {
      const checked = Boolean(data[field.key]);
      return (
        <div key={field.key} className={`col-span-full ${colSpan}`}>
          <label
            htmlFor={fieldId}
            className="flex items-start gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-xs text-slate-800 dark:text-slate-200 cursor-pointer"
          >
            <input
              id={fieldId}
              type="checkbox"
              disabled={isDisabled}
              checked={checked}
              onChange={(e) =>
                updateField(
                  field.key,
                  e.target.checked as unknown as AgentCategorySpecificData[typeof field.key]
                )
              }
              className="mt-0.5 h-4 w-4 accent-emerald-600"
            />
            <span className="font-semibold">
              {field.label}
              {field.required && <span className="ml-1 text-red-600">*</span>}
            </span>
          </label>
          {helperOrErrorNode}
        </div>
      );
    }

    if (field.type === 'select') {
      const rawVal = typeof data[field.key] === 'string' ? (data[field.key] as string) : '';
      return (
        <div key={field.key} className={`col-span-full ${colSpan}`}>
          {labelNode}
          <select
            id={fieldId}
            disabled={isDisabled}
            required={field.required}
            aria-required={field.required}
            value={rawVal}
            onChange={(e) =>
              updateField(
                field.key,
                e.target.value as AgentCategorySpecificData[typeof field.key]
              )
            }
            className={`min-h-[42px] sm:min-h-0 w-full rounded-lg border bg-white dark:bg-slate-800 p-2 text-xs font-semibold outline-none ${toneClass} ${borderClass}`}
          >
            <option value="">Sélectionner...</option>
            {(field.options || []).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {helperOrErrorNode}
        </div>
      );
    }

    if (field.type === 'textarea') {
      const textVal = typeof data[field.key] === 'string' ? (data[field.key] as string) : '';
      return (
        <div key={field.key} className={`col-span-full ${colSpan}`}>
          {labelNode}
          <textarea
            id={fieldId}
            rows={2}
            disabled={isDisabled}
            required={field.required}
            aria-required={field.required}
            maxLength={field.validation?.maxLength}
            value={textVal}
            onChange={(e) =>
              updateField(
                field.key,
                e.target.value as AgentCategorySpecificData[typeof field.key]
              )
            }
            placeholder={field.placeholder}
            className={`w-full rounded-lg border bg-white dark:bg-slate-800 p-2 text-xs placeholder:text-slate-400 outline-none ${toneClass} ${borderClass}`}
          />
          {helperOrErrorNode}
        </div>
      );
    }

    if (field.type === 'number' || field.type === 'currency') {
      const numVal =
        typeof data[field.key] === 'number'
          ? (data[field.key] as number)
          : (typeof field.defaultValue === 'number' ? field.defaultValue : 0);
      return (
        <div key={field.key} className={colSpan}>
          {labelNode}
          <input
            id={fieldId}
            type="number"
            min={field.validation?.min}
            max={field.validation?.max}
            step={field.validation?.step ?? (field.type === 'currency' ? '0.01' : '1')}
            disabled={isDisabled}
            required={field.required}
            aria-required={field.required}
            value={numVal}
            onChange={(e) =>
              updateField(
                field.key,
                Number(e.target.value) as AgentCategorySpecificData[typeof field.key]
              )
            }
            className={`min-h-[42px] sm:min-h-0 w-full rounded-lg border bg-white dark:bg-slate-800 p-2 text-xs font-bold tabular-nums outline-none ${toneClass} ${borderClass}`}
          />
          {helperOrErrorNode}
        </div>
      );
    }

    const strVal = typeof data[field.key] === 'string' ? (data[field.key] as string) : '';
    return (
      <div key={field.key} className={`col-span-full ${colSpan}`}>
        {labelNode}
        <input
          id={fieldId}
          type={field.type === 'date' ? 'date' : 'text'}
          disabled={isDisabled}
          required={field.required}
          aria-required={field.required}
          maxLength={field.validation?.maxLength}
          value={strVal}
          onChange={(e) =>
            updateField(
              field.key,
              e.target.value as AgentCategorySpecificData[typeof field.key]
            )
          }
          placeholder={field.placeholder}
          className={`min-h-[42px] sm:min-h-0 w-full rounded-lg border bg-white dark:bg-slate-800 p-2 text-xs placeholder:text-slate-400 outline-none ${toneClass} ${borderClass}`}
        />
        {helperOrErrorNode}
      </div>
    );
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
              Champs pilotés par schéma JSON :{' '}
              <strong className="text-slate-900 dark:text-white">{formConfig.label}</strong>
            </p>
          </div>
          {formMode === 'guide' && (
            <button
              type="button"
              onClick={() => setShowAllCategoryFields((v) => !v)}
              className="text-xs font-semibold text-amber-700 dark:text-amber-500 hover:underline"
            >
              {showAllCategoryFields
                ? 'Restreindre aux champs essentiels'
                : 'Afficher tous les champs du volet'}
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
                  <Icon
                    className={`h-4 w-4 ${
                      isSelected
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  />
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
              <Plus
                className={`h-4 w-4 ${category === 'autre' ? 'text-[#C58B39]' : 'text-slate-500'}`}
              />
              <span className="text-[11px] leading-tight">Autre (+)</span>
            </button>
          </div>
        </div>
      )}

      {/* Rendu dynamique des volets métier pilotés par ReportConfigService */}
      {groupedSections.map(({ sourceCategory, schema, fields }) => {
        const SectionIcon = CATEGORY_ICON_MAP[sourceCategory] || Briefcase;
        const containerTone =
          sourceCategory === 'autre'
            ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/30'
            : sourceCategory === 'polyvalent'
              ? 'border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/40'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900';

        return (
          <div
            key={sourceCategory}
            className={`rounded-xl border p-3.5 space-y-3 shadow-2xs ${containerTone}`}
          >
            <div className="flex items-start gap-2 border-b border-slate-200/70 dark:border-slate-800 pb-2">
              <SectionIcon className="h-4 w-4 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div>
                <h5 className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wide">
                  {schema.title}
                </h5>
                {schema.description && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {schema.description}
                  </p>
                )}
              </div>
            </div>

            {schema.ruleNotice && (
              <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 p-2 text-[11px] text-amber-900 dark:text-amber-200 border border-amber-200 dark:border-amber-900/60">
                <strong>Règle de traçabilité :</strong> {schema.ruleNotice}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
              {fields.map((field) => renderField(field))}
            </div>
          </div>
        );
      })}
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
