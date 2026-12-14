import { describe, expect, it } from 'vitest';
import { formatCompactUserName, getAbbreviatedInitials } from '../userNameFormat';

describe('userNameFormat', () => {
  it('conserve le nom complet lorsqu’il tient sur la ligne', () => {
    expect(formatCompactUserName('Jean Kasongo', 20)).toBe('Jean Kasongo');
    expect(formatCompactUserName('  Aline   Mbuyi  ', 20)).toBe('Aline Mbuyi');
  });

  it('abrège au prénom lorsque le nom complet est trop long', () => {
    expect(formatCompactUserName('Jean-Baptiste Kabongo Mukendi', 18)).toBe('Jean-Baptiste');
    expect(formatCompactUserName('Emmanuel Tshisekedi Wa Mulumba', 15)).toBe('Emmanuel');
  });

  it('abrège aux initiales lorsque même le prénom dépasse la limite', () => {
    expect(formatCompactUserName('Barthélemy-Christophore Lumumba', 10)).toBe('B.L');
    expect(formatCompactUserName('Jean Kasongo Mbuyi', 4)).toBe('JM');
    expect(formatCompactUserName('Antananarivo', 8)).toBe('AN');
  });

  it('gère les emails et les valeurs vides proprement', () => {
    expect(formatCompactUserName('jean.kasongo@etsamani.cd', 14)).toBe('jean');
    expect(formatCompactUserName('', 14)).toBe('Utilisateur');
    expect(formatCompactUserName(null, 14, 'Système')).toBe('Système');
    expect(getAbbreviatedInitials('Patrick Ilunga Kalala')).toBe('P.I.K');
  });
});
