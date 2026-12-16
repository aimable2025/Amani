import { describe, expect, it } from 'vitest';
import {
  OTHER_CHOICE_VALUE,
  appendCustomPrecision,
  isCustomChoiceValue,
  mergeCheckedItemsWithCustom,
  resolveFreeTextChoice,
} from '../customFormChoices';

describe('customFormChoices', () => {
  const options = [
    { value: 'vodacom', label: 'Vodacom M-Pesa' },
    { value: 'airtel', label: 'Airtel Money' },
  ];

  it('detects predefined vs custom choice values', () => {
    expect(isCustomChoiceValue('vodacom', options)).toBe(false);
    expect(isCustomChoiceValue(OTHER_CHOICE_VALUE, options)).toBe(true);
    expect(isCustomChoiceValue('Equity BCDC', options)).toBe(true);
    expect(isCustomChoiceValue('', options)).toBe(false);
  });

  it('resolves free text choice when Autre is active', () => {
    expect(resolveFreeTextChoice(OTHER_CHOICE_VALUE, true, '  Rawbank Illicocash  ')).toBe(
      'Rawbank Illicocash',
    );
    expect(resolveFreeTextChoice('vodacom', false, 'ignored')).toBe('vodacom');
    expect(resolveFreeTextChoice(OTHER_CHOICE_VALUE, true, '   ', 'Autre')).toBe('Autre');
  });

  it('appends custom precision cleanly without duplicating', () => {
    const first = appendCustomPrecision('Dépôt urgent', 'Opérateur', 'Illicocash');
    expect(first).toBe('Dépôt urgent · [Opérateur : Illicocash]');
    const duplicate = appendCustomPrecision(first, 'Opérateur', 'Illicocash');
    expect(duplicate).toBe(first);
    expect(appendCustomPrecision('', 'Preuve', 'Bordereau banque')).toBe(
      '[Preuve : Bordereau banque]',
    );
  });

  it('merges checked checkbox items with custom Autre/+ value', () => {
    expect(mergeCheckedItemsWithCustom(['a', 'b'], false, 'c')).toEqual(['a', 'b']);
    expect(mergeCheckedItemsWithCustom(['a', 'b'], true, '  c  ')).toEqual(['a', 'b', 'c']);
    expect(mergeCheckedItemsWithCustom(['a', 'b'], true, '   ')).toEqual(['a', 'b']);
  });
});
