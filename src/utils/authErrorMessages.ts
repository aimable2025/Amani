export type AuthDiagnosticState =
  | 'loading'
  | 'authenticated'
  | 'unauthenticated'
  | 'loading_profile'
  | 'profile_not_found'
  | 'suspended'
  | 'disabled'
  | 'rejected'
  | 'pending_approval'
  | 'access_denied'
  | 'network_error'
  | 'config_error';

export interface MappedAuthError {
  code: string;
  message: string;
  state?: AuthDiagnosticState;
  isCredentialError: boolean;
  isProfileOrRuleError: boolean;
  isNetworkError: boolean;
}

/**
 * Normalise uniquement l'adresse email (suppression des espaces externes + minuscules).
 * Ne jamais modifier le mot de passe saisi par l'utilisateur.
 */
export function normalizeLoginEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateLoginInput(
  emailInput: string,
  passwordInput?: string
): { valid: boolean; normalizedEmail: string; errorMessage?: string } {
  const normalizedEmail = normalizeLoginEmail(emailInput || '');
  if (!normalizedEmail) {
    return {
      valid: false,
      normalizedEmail,
      errorMessage: 'Veuillez renseigner votre adresse email.',
    };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    return {
      valid: false,
      normalizedEmail,
      errorMessage: "Format d'adresse email invalide. Veuillez vérifier votre saisie.",
    };
  }
  if (typeof passwordInput !== 'string' || passwordInput.length === 0) {
    return {
      valid: false,
      normalizedEmail,
      errorMessage: 'Veuillez renseigner votre mot de passe.',
    };
  }
  return {
    valid: true,
    normalizedEmail,
  };
}

export function extractFirebaseErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') {
    return '';
  }
  const maybeCode = (err as { code?: unknown }).code;
  if (typeof maybeCode === 'string' && maybeCode.trim().length > 0) {
    return maybeCode.trim();
  }
  const maybeMessage = (err as { message?: unknown }).message;
  if (typeof maybeMessage === 'string') {
    const authMatch = maybeMessage.match(/\((auth\/[a-z0-9-]+)\)/i);
    if (authMatch?.[1]) {
      return authMatch[1].toLowerCase();
    }
    const lower = maybeMessage.toLowerCase();
    if (
      lower.includes('permission-denied') ||
      lower.includes('missing or insufficient permissions')
    ) {
      return 'permission-denied';
    }
    if (
      lower.includes('failed to get document because the client is offline') ||
      lower.includes('client is offline') ||
      lower.includes('network-request-failed')
    ) {
      return 'unavailable';
    }
  }
  return '';
}

export function classifyAndMapAuthError(
  err: unknown,
  options?: {
    isOnline?: boolean;
    phase?: 'auth' | 'profile' | 'register' | 'reset' | 'admin_create';
  }
): MappedAuthError {
  const code = extractFirebaseErrorCode(err);
  const rawMessage = err instanceof Error ? err.message : '';
  const phase = options?.phase || 'auth';
  const isOnline =
    options?.isOnline !== undefined
      ? options.isOnline
      : typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : true;

  if (code === 'auth/invalid-credential') {
    return {
      code,
      message:
        'Email ou mot de passe incorrect. Vérifiez vos identifiants ou réinitialisez votre mot de passe.',
      state: 'unauthenticated',
      isCredentialError: true,
      isProfileOrRuleError: false,
      isNetworkError: false,
    };
  }

  if (code === 'auth/user-not-found') {
    return {
      code,
      message: 'Aucun compte enregistré avec cette adresse email.',
      state: 'unauthenticated',
      isCredentialError: true,
      isProfileOrRuleError: false,
      isNetworkError: false,
    };
  }

  if (code === 'auth/wrong-password') {
    return {
      code,
      message:
        'Mot de passe incorrect. Vérifiez votre saisie (attention aux majuscules et espaces).',
      state: 'unauthenticated',
      isCredentialError: true,
      isProfileOrRuleError: false,
      isNetworkError: false,
    };
  }

  if (code === 'auth/invalid-email') {
    return {
      code,
      message: "Format d'adresse email invalide. Veuillez vérifier votre saisie.",
      state: 'unauthenticated',
      isCredentialError: true,
      isProfileOrRuleError: false,
      isNetworkError: false,
    };
  }

  if (code === 'auth/too-many-requests') {
    return {
      code,
      message:
        'Trop de tentatives de connexion. Veuillez patienter quelques minutes avant de réessayer.',
      state: 'unauthenticated',
      isCredentialError: false,
      isProfileOrRuleError: false,
      isNetworkError: false,
    };
  }

  if (code === 'auth/user-disabled') {
    return {
      code,
      message: "Ce compte utilisateur a été désactivé par l'administration.",
      state: 'disabled',
      isCredentialError: false,
      isProfileOrRuleError: false,
      isNetworkError: false,
    };
  }

  if (code === 'auth/email-already-in-use') {
    return {
      code,
      message:
        phase === 'admin_create'
          ? 'Un compte Firebase Authentication existe déjà avec cette adresse email. Utilisez un autre email ou liez le compte existant via son UID.'
          : 'Un compte existe déjà avec cette adresse email. Connectez-vous ou utilisez « Mot de passe oublié ? ».',
      state: 'unauthenticated',
      isCredentialError: false,
      isProfileOrRuleError: false,
      isNetworkError: false,
    };
  }

  if (code === 'auth/weak-password') {
    return {
      code,
      message:
        'Le mot de passe est trop faible. Il doit contenir au moins 6 caractères.',
      state: 'unauthenticated',
      isCredentialError: false,
      isProfileOrRuleError: false,
      isNetworkError: false,
    };
  }

  if (code === 'auth/expired-action-code') {
    return {
      code,
      message:
        'Ce code ou lien de réinitialisation a expiré. Veuillez en demander un nouveau.',
      state: 'unauthenticated',
      isCredentialError: false,
      isProfileOrRuleError: false,
      isNetworkError: false,
    };
  }

  if (code === 'auth/invalid-action-code') {
    return {
      code,
      message: 'Code de réinitialisation invalide ou déjà utilisé.',
      state: 'unauthenticated',
      isCredentialError: false,
      isProfileOrRuleError: false,
      isNetworkError: false,
    };
  }

  if (
    code === 'permission-denied' ||
    code === 'firestore/permission-denied'
  ) {
    return {
      code: 'permission-denied',
      message:
        phase === 'register'
          ? "Votre compte d'authentification a été créé, mais l'enregistrement de votre profil Firestore a été refusé par les règles de sécurité."
          : "Authentification réussie, mais l'accès à votre profil utilisateur Firestore est refusé par les règles de sécurité (permission-denied). Contactez l'Administrateur Système.",
      state: 'access_denied',
      isCredentialError: false,
      isProfileOrRuleError: true,
      isNetworkError: false,
    };
  }

  if (
    code === 'auth/network-request-failed' ||
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    !isOnline
  ) {
    return {
      code: code || 'network-error',
      message:
        phase === 'profile'
          ? 'Authentification réussie, mais le serveur Firestore est inaccessible. Vérifiez votre connexion Internet.'
          : 'Connexion Internet requise pour vérifier vos identifiants. Vérifiez votre réseau.',
      state: 'network_error',
      isCredentialError: false,
      isProfileOrRuleError: false,
      isNetworkError: true,
    };
  }

  return {
    code: code || 'unknown',
    message:
      rawMessage && !rawMessage.startsWith('Firebase:')
        ? rawMessage
        : 'Impossible de finaliser l’authentification. Veuillez réessayer ou contacter le support.',
    state: phase === 'profile' ? 'profile_not_found' : 'unauthenticated',
    isCredentialError: false,
    isProfileOrRuleError: phase === 'profile',
    isNetworkError: false,
  };
}
