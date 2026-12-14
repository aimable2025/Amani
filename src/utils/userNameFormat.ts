export function getAbbreviatedInitials(fullName?: string | null): string {
  const normalized = (fullName || '').trim().replace(/\s+/g, ' ');
  if (!normalized) {
    return 'U';
  }
  const cleaned = normalized.includes('@')
    ? normalized.split('@')[0].replace(/[._-]+/g, ' ').trim()
    : normalized;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return 'U';
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return parts
    .slice(0, 3)
    .map((part) => part.charAt(0).toUpperCase())
    .join('.');
}

/**
 * Formate un nom d'utilisateur pour qu'il reste sur une seule ligne à droite de sa photo de profil.
 * - S'il tient dans `maxLength`, le nom complet est conservé.
 * - S'il est trop long et comporte plusieurs mots, il est abrégé au prénom (premier mot).
 * - Si même le prénom dépasse `maxLength` (ou pour un nom très compact), il est abrégé aux initiales.
 */
export function formatCompactUserName(
  fullName?: string | null,
  maxLength = 20,
  fallback = 'Utilisateur'
): string {
  const normalized = (fullName || '').trim().replace(/\s+/g, ' ');
  if (!normalized) {
    return fallback;
  }

  const safeLimit = Math.max(2, maxLength);
  if (normalized.length <= safeLimit) {
    return normalized;
  }

  const cleaned = normalized.includes('@')
    ? normalized.split('@')[0].replace(/[._-]+/g, ' ').trim()
    : normalized;
  const parts = cleaned.split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return fallback;
  }

  if (parts.length > 1 && safeLimit > 4 && parts[0].length <= safeLimit) {
    return parts[0];
  }

  const dottedInitials = getAbbreviatedInitials(cleaned);
  if (dottedInitials.length <= safeLimit) {
    return dottedInitials;
  }

  if (parts.length >= 2) {
    const compactTwo = (
      parts[0].charAt(0) + parts[parts.length - 1].charAt(0)
    ).toUpperCase();
    return compactTwo.slice(0, safeLimit);
  }

  return parts[0].slice(0, Math.min(2, safeLimit)).toUpperCase();
}
