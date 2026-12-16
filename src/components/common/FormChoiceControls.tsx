import React from 'react';
import { Check, Plus, X } from 'lucide-react';
import { OTHER_CHOICE_VALUE, type ChoiceOption } from '../../utils/customFormChoices';

interface SelectWithOtherProps {
  id?: string;
  label?: string;
  helperText?: string;
  value: string;
  options: readonly ChoiceOption[];
  onChange: (value: string) => void;
  /**
   * Mode "enum" : garde `value` dans les options techniques si le modèle l'exige,
   * tout en gérant une valeur libre via `customValue` et `onCustomValueChange`.
   * Mode "free" (par défaut) : `onChange` reçoit directement la valeur personnalisée.
   */
  mode?: 'free' | 'enum';
  customActive?: boolean;
  onCustomActiveChange?: (active: boolean) => void;
  customValue?: string;
  onCustomValueChange?: (value: string) => void;
  otherButtonLabel?: string;
  otherPlaceholder?: string;
  otherHint?: string;
  emptyOptionLabel?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  selectClassName?: string;
}

/**
 * Liste déroulante claire avec bouton "+" / "Autre" intégré.
 * Lorsque l'utilisateur active "Autre" / "+", un champ de saisie apparaît immédiatement
 * pour lui permettre de saisir sa propre valeur au lieu de se limiter aux choix prédéfinis.
 */
export function SelectWithOther({
  id,
  label,
  helperText,
  value,
  options,
  onChange,
  mode = 'free',
  customActive,
  onCustomActiveChange,
  customValue,
  onCustomValueChange,
  otherButtonLabel = 'Autre',
  otherPlaceholder = 'Précisez votre propre valeur...',
  otherHint,
  emptyOptionLabel,
  required = false,
  disabled = false,
  className = '',
  selectClassName = '',
}: SelectWithOtherProps) {
  const valueIsPreset = options.some((opt) => opt.value === value);
  const [internalOtherOpen, setInternalOtherOpen] = React.useState<boolean>(
    () => mode === 'free' && Boolean(value) && !valueIsPreset,
  );
  const [internalCustomText, setInternalCustomText] = React.useState<string>(
    () => (mode === 'free' && !valueIsPreset ? value : ''),
  );

  React.useEffect(() => {
    if (mode === 'free') {
      const preset = options.some((opt) => opt.value === value) || value === '';
      if (!preset) {
        setInternalOtherOpen(true);
        setInternalCustomText(value === OTHER_CHOICE_VALUE ? '' : value);
      }
    }
  }, [mode, options, value]);

  const isOtherOpen = customActive ?? internalOtherOpen;
  const activeCustomText = customValue ?? internalCustomText;

  const setOtherOpen = (next: boolean) => {
    if (onCustomActiveChange) {
      onCustomActiveChange(next);
    } else {
      setInternalOtherOpen(next);
    }
  };

  const setCustomText = (next: string) => {
    if (onCustomValueChange) {
      onCustomValueChange(next);
    } else {
      setInternalCustomText(next);
    }
    if (mode === 'free') {
      onChange(next);
    }
  };

  const handleSelectChange = (nextVal: string) => {
    if (nextVal === OTHER_CHOICE_VALUE) {
      setOtherOpen(true);
      if (mode === 'free') {
        onChange(activeCustomText);
      }
      return;
    }
    setOtherOpen(false);
    if (mode === 'enum' && onCustomValueChange) {
      onCustomValueChange('');
    }
    onChange(nextVal);
  };

  const handleToggleOtherButton = () => {
    if (disabled) return;
    const next = !isOtherOpen;
    setOtherOpen(next);
    if (next) {
      if (mode === 'free') {
        onChange(activeCustomText);
      }
    } else {
      if (mode === 'enum' && onCustomValueChange) {
        onCustomValueChange('');
      } else if (mode === 'free' && !options.some((opt) => opt.value === value)) {
        onChange(options[0]?.value ?? '');
      }
    }
  };

  const selectValue =
    isOtherOpen && mode === 'free'
      ? OTHER_CHOICE_VALUE
      : isOtherOpen && mode === 'enum' && !valueIsPreset
        ? OTHER_CHOICE_VALUE
        : value;

  return (
    <div className={`space-y-1.5 ${className}`}>
      {label && (
        <label
          htmlFor={id}
          className="block text-xs font-bold text-slate-700 dark:text-slate-300"
        >
          {label}
          {required && <span className="ml-0.5 text-rose-600">*</span>}
        </label>
      )}

      <div className="flex items-stretch gap-1.5">
        <select
          id={id}
          disabled={disabled}
          required={required && !isOtherOpen}
          value={selectValue}
          onChange={(e) => handleSelectChange(e.target.value)}
          className={
            selectClassName ||
            'min-h-[42px] sm:min-h-0 flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 outline-none focus:border-emerald-600 dark:focus:border-emerald-500 disabled:opacity-60'
          }
        >
          {emptyOptionLabel !== undefined && (
            <option value="">{emptyOptionLabel}</option>
          )}
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
          <option value={OTHER_CHOICE_VALUE}>
            + {otherButtonLabel} (saisir ma propre valeur)
          </option>
        </select>

        <button
          type="button"
          disabled={disabled}
          onClick={handleToggleOtherButton}
          aria-pressed={isOtherOpen}
          title={isOtherOpen ? 'Revenir à la liste prédéfinie' : 'Saisir une autre valeur personnalisée'}
          className={`inline-flex min-h-[42px] sm:min-h-0 shrink-0 items-center gap-1 rounded-lg border px-2.5 py-2 text-xs font-bold transition disabled:opacity-50 ${
            isOtherOpen
              ? 'border-[#C58B39] bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200'
              : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
          }`}
        >
          {isOtherOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          <span>{otherButtonLabel}</span>
        </button>
      </div>

      {helperText && !isOtherOpen && (
        <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
          {helperText}
        </p>
      )}

      {isOtherOpen && (
        <div className="rounded-lg border border-amber-300/80 dark:border-amber-800/80 bg-amber-50/60 dark:bg-amber-950/30 p-2.5 space-y-1">
          <input
            type="text"
            disabled={disabled}
            required={required}
            value={activeCustomText}
            onChange={(e) => setCustomText(e.target.value)}
            placeholder={otherPlaceholder}
            autoFocus
            className="min-h-[40px] sm:min-h-0 w-full rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20"
          />
          {otherHint && (
            <p className="text-[10px] text-amber-800 dark:text-amber-300">
              {otherHint}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

interface RadioGroupWithOtherProps {
  name: string;
  label?: string;
  helperText?: string;
  value: string;
  options: readonly ChoiceOption[];
  onChange: (value: string) => void;
  mode?: 'free' | 'enum';
  customActive?: boolean;
  onCustomActiveChange?: (active: boolean) => void;
  customValue?: string;
  onCustomValueChange?: (value: string) => void;
  otherLabel?: string;
  otherPlaceholder?: string;
  disabled?: boolean;
  required?: boolean;
  columnsClassName?: string;
}

/**
 * Groupe de boutons radio visuellement clairs avec une option explicite "Autre (+)"
 * ouvrant un champ texte pour saisir la valeur correspondante.
 */
export function RadioGroupWithOther({
  name,
  label,
  helperText,
  value,
  options,
  onChange,
  mode = 'enum',
  customActive,
  onCustomActiveChange,
  customValue,
  onCustomValueChange,
  otherLabel = 'Autre (+)',
  otherPlaceholder = 'Précisez votre choix personnalisé...',
  disabled = false,
  required = false,
  columnsClassName = 'grid grid-cols-1 sm:grid-cols-2 gap-2',
}: RadioGroupWithOtherProps) {
  const [internalOpen, setInternalOpen] = React.useState(false);
  const [internalText, setInternalText] = React.useState('');

  const isOpen = customActive ?? internalOpen;
  const textValue = customValue ?? internalText;

  const setOpen = (next: boolean) => {
    if (onCustomActiveChange) onCustomActiveChange(next);
    else setInternalOpen(next);
  };

  const setText = (next: string) => {
    if (onCustomValueChange) onCustomValueChange(next);
    else setInternalText(next);
    if (mode === 'free') onChange(next);
  };

  return (
    <fieldset className="space-y-2" disabled={disabled}>
      {label && (
        <legend className="text-xs font-bold text-slate-700 dark:text-slate-300">
          {label}
          {required && <span className="ml-0.5 text-rose-600">*</span>}
        </legend>
      )}
      {helperText && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">{helperText}</p>
      )}

      <div className={columnsClassName}>
        {options.map((opt) => {
          const checked = !isOpen && value === opt.value;
          return (
            <label
              key={opt.value}
              className={`flex min-h-[44px] sm:min-h-0 cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 text-xs transition ${
                checked
                  ? 'border-[#0B192C] dark:border-[#C58B39] bg-slate-900/5 dark:bg-amber-950/30 text-slate-950 dark:text-white shadow-2xs'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <input
                type="radio"
                name={name}
                value={opt.value}
                checked={checked}
                onChange={() => {
                  setOpen(false);
                  if (mode === 'enum' && onCustomValueChange) {
                    onCustomValueChange('');
                  }
                  onChange(opt.value);
                }}
                className="mt-0.5 h-4 w-4 accent-[#0B192C] dark:accent-[#C58B39]"
              />
              <span className="min-w-0">
                <span className="block font-bold">{opt.label}</span>
                {opt.description && (
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    {opt.description}
                  </span>
                )}
              </span>
            </label>
          );
        })}

        <label
          className={`flex min-h-[44px] sm:min-h-0 cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 text-xs transition ${
            isOpen
              ? 'border-[#C58B39] bg-amber-50 dark:bg-amber-950/40 text-amber-950 dark:text-amber-100 shadow-2xs'
              : 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <input
            type="radio"
            name={name}
            value={OTHER_CHOICE_VALUE}
            checked={isOpen}
            onChange={() => {
              setOpen(true);
              if (mode === 'free') onChange(textValue);
            }}
            className="mt-0.5 h-4 w-4 accent-[#C58B39]"
          />
          <span className="min-w-0">
            <span className="inline-flex items-center gap-1 font-bold">
              <Plus className="h-3.5 w-3.5" />
              {otherLabel}
            </span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400">
              Saisir une valeur personnalisée
            </span>
          </span>
        </label>
      </div>

      {isOpen && (
        <input
          type="text"
          required={required}
          value={textValue}
          onChange={(e) => setText(e.target.value)}
          placeholder={otherPlaceholder}
          autoFocus
          className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20"
        />
      )}
    </fieldset>
  );
}

interface CheckboxOtherOptionProps {
  checked: boolean;
  onToggle: (checked: boolean) => void;
  customValue: string;
  onCustomValueChange: (value: string) => void;
  label?: string;
  description?: string;
  placeholder?: string;
  requiredWhenChecked?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * Case à cocher "Autre (+)" destinée à être ajoutée à tout groupe de cases à cocher.
 * Lorsqu'elle est activée, elle affiche immédiatement le champ de saisie correspondant.
 */
export function CheckboxOtherOption({
  checked,
  onToggle,
  customValue,
  onCustomValueChange,
  label = 'Autre (+ Préciser)',
  description = 'Activez cette option pour ajouter votre propre valeur ou précision.',
  placeholder = 'Saisissez votre valeur personnalisée...',
  requiredWhenChecked = false,
  disabled = false,
  className = '',
}: CheckboxOtherOptionProps) {
  return (
    <div
      className={`rounded-xl border transition ${
        checked
          ? 'border-[#C58B39] bg-amber-50/70 dark:bg-amber-950/30 p-3 space-y-2'
          : 'border-dashed border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 p-2.5'
      } ${className}`}
    >
      <label className="flex min-h-[38px] sm:min-h-0 cursor-pointer items-center justify-between gap-3 text-xs">
        <span className="flex items-center gap-2.5 min-w-0">
          <input
            type="checkbox"
            disabled={disabled}
            checked={checked}
            onChange={(e) => onToggle(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-[#C58B39]"
          />
          <span className="min-w-0">
            <span className="inline-flex items-center gap-1 font-bold text-slate-900 dark:text-white">
              {checked ? <Check className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" /> : <Plus className="h-3.5 w-3.5 text-slate-500" />}
              {label}
            </span>
            {description && (
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                {description}
              </span>
            )}
          </span>
        </span>
      </label>

      {checked && (
        <input
          type="text"
          disabled={disabled}
          required={requiredWhenChecked}
          value={customValue}
          onChange={(e) => onCustomValueChange(e.target.value)}
          placeholder={placeholder}
          autoFocus
          className="min-h-[42px] sm:min-h-0 w-full rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-900 dark:text-white placeholder:text-slate-400 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20"
        />
      )}
    </div>
  );
}
