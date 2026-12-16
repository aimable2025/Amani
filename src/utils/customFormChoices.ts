export const OTHER_CHOICE_VALUE = '__autre__';

export interface ChoiceOption {
  value: string;
  label: string;
  description?: string;
}

/**
 * Détermine si une valeur libre correspond à un choix personnalisé (hors liste prédéfinie).
 */
export function isCustomChoiceValue(
  value: string,
  options: readonly ChoiceOption[],
): boolean {
  if (!value) return false;
  if (value === OTHER_CHOICE_VALUE) return true;
  return !options.some((opt) => opt.value === value);
}

/**
 * Résout la valeur finale d'un champ libre avec option "Autre (+)".
 * Si "Autre" est actif, renvoie la valeur saisie par l'utilisateur (ou le repli).
 */
export function resolveFreeTextChoice(
  selectedOrDirectValue: string,
  isOtherActive: boolean,
  customText: string,
  fallback = '',
): string {
  if (isOtherActive || selectedOrDirectValue === OTHER_CHOICE_VALUE) {
    const trimmed = customText.trim();
    return trimmed.length > 0 ? trimmed : fallback;
  }
  return selectedOrDirectValue;
}

/**
 * Ajoute proprement une précision personnalisée (saisie via "Autre" / "+")
 * dans un champ d'observations/notes sans dupliquer les espaces.
 */
export function appendCustomPrecision(
  baseText: string | undefined | null,
  fieldLabel: string,
  customValue: string | undefined | null,
): string {
  const cleanBase = (baseText ?? '').trim();
  const cleanCustom = (customValue ?? '').trim();
  if (!cleanCustom) return cleanBase;
  const entry = `[${fieldLabel} : ${cleanCustom}]`;
  if (!cleanBase) return entry;
  if (cleanBase.includes(entry)) return cleanBase;
  return `${cleanBase} · ${entry}`;
}

/**
 * Fusionne une liste de cases cochées prédéfinies avec une entrée libre activée via "Autre" / "+".
 */
export function mergeCheckedItemsWithCustom(
  selectedItems: readonly string[],
  customEnabled: boolean,
  customValue: string,
): string[] {
  const base = selectedItems.filter(Boolean);
  if (!customEnabled) return base;
  const trimmed = customValue.trim();
  if (!trimmed) return base;
  return base.includes(trimmed) ? base : [...base, trimmed];
}
