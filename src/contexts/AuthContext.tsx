import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  updateProfile,
  updateEmail,
  type User,
} from 'firebase/auth';
import { auth, isFirebaseConfigured } from '../lib/firebase';
import { db as dexieDb } from '../lib/db';
import { notifyUserDirectoryUpdated } from '../services/UserDirectoryCache';
import {
  createPendingUserProfile,
  getUserProfile,
  resolveAndRepairUserProfile,
  updateUserProfile,
  type PendingUserProfileInput,
} from '../services/UserProfileService';
import {
  isReferenceSystemAdminEmail,
  verifyAndEnsureSystemAdmin,
  REFERENCE_SYSTEM_ADMIN_EMAIL,
} from '../services/AdminAuthVerificationService';
import { recordAuditLog } from '../services/AuditService';
import {
  clearSessionLoginTimestamp,
  getCachedSecurityPolicy,
  getSessionLoginTimestamp,
  isSessionInvalidatedByForceReauth,
  loadSecurityPolicy,
  recordSessionLoginTimestamp,
} from '../services/SecurityPolicyService';
import {
  classifyAndMapAuthError,
  normalizeLoginEmail,
  validateLoginInput,
  type AuthDiagnosticState,
} from '../utils/authErrorMessages';
import type {
  AccountStatus,
  AppUser,
  PublicRegistrationRole,
  UserRole,
} from '../types/auth';

export interface PublicRegistrationFormInput {
  email: string;
  password: string;
  phone: string;
  firstName: string;
  lastName: string;
  postName?: string;
  gender?: string;
  requestedRole: PublicRegistrationRole;
  province?: string;
  profession?: string;
  agencyId?: string;
  photoURL?: string | null;
}

interface AuthContextValue {
  user: AppUser | null;
  firebaseUser: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  authStatus: AuthDiagnosticState;
  authError: string | null;
  clearAuthError: () => void;
  role: UserRole | null;
  isAdministrateurSysteme: boolean;
  isDirecteurGeneral: boolean;
  isAdministrateurAgence: boolean;
  isAgent: boolean;
  isClient: boolean;
  isAbonne: boolean;
  canAccessProtectedModules: boolean;
  hasPermission: (permission: string) => boolean;
  signIn: (email: string, password?: string) => Promise<void>;
  signInWithBiometrics: (targetUser: AppUser, options?: { biometricMethod?: string }) => Promise<void>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  confirmResetPassword: (oobCode: string, newPassword: string) => Promise<void>;
  registerPublicUser: (input: PublicRegistrationFormInput) => Promise<void>;
  updateProfilePhoto: (photoDataUrl: string | null) => Promise<void>;
  updateBasicProfile: (input: {
    displayName?: string;
    email?: string;
    phone?: string;
    photoURL?: string | null;
  }) => Promise<{ success: boolean; message: string }>;
  refreshUser: () => Promise<AppUser | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AUTH_SESSION_STORAGE_KEY = 'ets_amani_session_user';
const STORAGE_KEY = AUTH_SESSION_STORAGE_KEY;

// Helper interne pour normaliser les rôles et permissions sans contourner les statuts de suspension
const normalizeUserPermissions = (rawUser: AppUser): AppUser => {
  const normalizedRole = rawUser.role
    ? (rawUser.role.trim().toLowerCase() as UserRole)
    : ('client' as UserRole);

  const rawStatus = rawUser.status ? rawUser.status.trim().toLowerCase() : 'pending';
  const isSuspendedOrDisabled =
    rawStatus === 'suspended' ||
    rawStatus === 'disabled' ||
    rawStatus === 'rejected';

  const effectiveStatus = isSuspendedOrDisabled
    ? (rawStatus as AccountStatus)
    : rawStatus === 'active' || rawStatus === 'approved'
    ? 'active'
    : 'pending';

  const sanitizedPermissions = Array.isArray(rawUser.permissions)
    ? normalizedRole === 'administrateur_agence'
      ? rawUser.permissions.filter((p) => p !== 'registrations.validate')
      : rawUser.permissions
    : rawUser.permissions;

  return {
    ...rawUser,
    role: normalizedRole,
    permissions: sanitizedPermissions,
    status: effectiveStatus,
    isApproved: !isSuspendedOrDisabled && rawUser.isApproved === true,
  };
};

function deriveDiagnosticStateFromUser(normalized: AppUser): AuthDiagnosticState {
  if (normalized.status === 'suspended') return 'suspended';
  if (normalized.status === 'disabled') return 'disabled';
  if (normalized.status === 'rejected') return 'rejected';
  if (!normalized.isApproved || normalized.status === 'pending') return 'pending_approval';
  return 'authenticated';
}

function getSafeOfflineCachedProfile(uid: string): AppUser | null {
  try {
    const cached = localStorage.getItem(STORAGE_KEY);
    if (!cached) return null;
    const parsed = JSON.parse(cached) as AppUser;
    if (
      parsed &&
      parsed.uid === uid &&
      parsed.role !== 'administrateur_systeme' &&
      !isReferenceSystemAdminEmail(parsed.email)
    ) {
      return normalizeUserPermissions(parsed);
    }
  } catch {
    // ignore
  }
  return null;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authStatus, setAuthStatus] = useState<AuthDiagnosticState>('loading');
  const [authError, setAuthError] = useState<string | null>(null);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  useEffect(() => {
    let isMounted = true;
    let unsubscribeAuth: (() => void) | undefined;

    if (isFirebaseConfigured && auth) {
      unsubscribeAuth = onAuthStateChanged(auth, async (fbUser) => {
        if (!isMounted) return;
        setFirebaseUser(fbUser);

        if (!fbUser) {
          setUser(null);
          setAuthStatus('unauthenticated');
          try {
            localStorage.removeItem(STORAGE_KEY);
          } catch {
            // ignore
          }
          setIsLoading(false);
          return;
        }

        setAuthStatus('loading_profile');
        setAuthError(null);

        if (!getSessionLoginTimestamp(fbUser.uid)) {
          const fbSignInMs = fbUser.metadata?.lastSignInTime
            ? Date.parse(fbUser.metadata.lastSignInTime)
            : NaN;
          recordSessionLoginTimestamp(
            fbUser.uid,
            Number.isFinite(fbSignInMs) ? fbSignInMs : Date.now()
          );
        }

        try {
          const policy = await loadSecurityPolicy().catch(() => getCachedSecurityPolicy());
          if (!isMounted) return;
          if (
            isSessionInvalidatedByForceReauth({
              uid: fbUser.uid,
              policy,
              firebaseLastSignInTime: fbUser.metadata?.lastSignInTime,
            })
          ) {
            clearSessionLoginTimestamp(fbUser.uid);
            await firebaseSignOut(auth).catch(() => {});
            if (!isMounted) return;
            setUser(null);
            setFirebaseUser(null);
            setAuthStatus('unauthenticated');
            setAuthError(
              'Votre session a été révoquée par une directive de sécurité. Veuillez vous reconnecter.'
            );
            setIsLoading(false);
            return;
          }

          if (isReferenceSystemAdminEmail(fbUser.email)) {
            const adminResult = await verifyAndEnsureSystemAdmin(fbUser);
            if (!isMounted) return;
            if (adminResult.isVerifiedAdmin && adminResult.userProfile) {
              const normalized = normalizeUserPermissions(adminResult.userProfile);
              setUser(normalized);
              setAuthStatus(deriveDiagnosticStateFromUser(normalized));
              try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
              } catch {
                // ignore
              }
            } else {
              setUser(null);
              setAuthStatus('access_denied');
              setAuthError(
                adminResult.statusMessage ||
                  "Autorisation Administrateur Système refusée."
              );
            }
            setIsLoading(false);
            return;
          }

          const resolution = await resolveAndRepairUserProfile(fbUser, {
            preferServer: true,
          });
          if (!isMounted) return;

          if (resolution.profile) {
            const normalized = normalizeUserPermissions(resolution.profile);
            setUser(normalized);
            setAuthStatus(deriveDiagnosticStateFromUser(normalized));
            try {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
            } catch {
              // ignore
            }
            notifyUserDirectoryUpdated(normalized);
          } else if (resolution.status === 'network_error') {
            const offlineCached = getSafeOfflineCachedProfile(fbUser.uid);
            if (offlineCached) {
              setUser(offlineCached);
              setAuthStatus(deriveDiagnosticStateFromUser(offlineCached));
            } else {
              setUser(null);
              setAuthStatus('network_error');
              setAuthError(
                resolution.message ||
                  'Connexion réseau requise pour charger votre profil Firestore.'
              );
            }
          } else {
            setUser(null);
            try {
              localStorage.removeItem(STORAGE_KEY);
            } catch {
              // ignore
            }
            setAuthStatus(
              resolution.status === 'permission_denied'
                ? 'access_denied'
                : 'profile_not_found'
            );
            setAuthError(
              resolution.message ||
                'Profil utilisateur introuvable dans Firestore.'
            );
          }
        } catch (err) {
          if (!isMounted) return;
          const mapped = classifyAndMapAuthError(err, { phase: 'profile' });
          if (mapped.isNetworkError) {
            const offlineCached = getSafeOfflineCachedProfile(fbUser.uid);
            if (offlineCached) {
              setUser(offlineCached);
              setAuthStatus(deriveDiagnosticStateFromUser(offlineCached));
              setIsLoading(false);
              return;
            }
          }
          setUser(null);
          setAuthStatus(mapped.state || 'profile_not_found');
          setAuthError(mapped.message);
        } finally {
          if (isMounted) {
            setIsLoading(false);
          }
        }
      });
    } else {
      // Environnement sans Firebase configuré (ex: tests unitaires isolés)
      try {
        const cached = localStorage.getItem(STORAGE_KEY);
        if (cached) {
          const parsed = JSON.parse(cached) as AppUser;
          if (
            parsed.role !== 'administrateur_systeme' &&
            !isReferenceSystemAdminEmail(parsed.email)
          ) {
            const normalized = normalizeUserPermissions(parsed);
            setUser(normalized);
            setAuthStatus(deriveDiagnosticStateFromUser(normalized));
          } else {
            setAuthStatus('unauthenticated');
          }
        } else {
          setAuthStatus('unauthenticated');
        }
      } catch {
        setAuthStatus('unauthenticated');
      }
      setIsLoading(false);
    }

    return () => {
      isMounted = false;
      unsubscribeAuth?.();
    };
  }, []);

  const signIn = useCallback(
    async (emailInput: string, passwordInput?: string) => {
      const validation = validateLoginInput(emailInput, passwordInput);
      if (!validation.valid) {
        throw new Error(
          validation.errorMessage ||
            'Veuillez renseigner votre email et votre mot de passe.'
        );
      }

      const normalizedEmail = validation.normalizedEmail;
      const isRefAdmin = isReferenceSystemAdminEmail(normalizedEmail);
      const isOnline =
        typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
          ? navigator.onLine
          : true;

      if (!isOnline) {
        throw new Error(
          isRefAdmin
            ? "Authentification sécurisée requise : les privilèges d'Administrateur Système ne peuvent pas être accordés hors-ligne sans vérification Firebase Authentication."
            : 'Connexion Internet requise pour vérifier vos identifiants. Vérifiez votre réseau.'
        );
      }

      if (!isFirebaseConfigured || !auth) {
        throw new Error(
          "Service d'authentification Firebase indisponible. Vérifiez la configuration de l'application."
        );
      }

      setAuthError(null);

      let userCredential;
      try {
        userCredential = await signInWithEmailAndPassword(
          auth,
          normalizedEmail,
          passwordInput!
        );
      } catch (authErr) {
        const mapped = classifyAndMapAuthError(authErr, { phase: 'auth' });
        setAuthStatus('unauthenticated');
        throw new Error(mapped.message);
      }

      setFirebaseUser(userCredential.user);
      setAuthStatus('loading_profile');

      if (isRefAdmin) {
        const adminResult = await verifyAndEnsureSystemAdmin(userCredential.user);
        if (adminResult.isVerifiedAdmin && adminResult.userProfile) {
          recordSessionLoginTimestamp(userCredential.user.uid);
          const normalized = normalizeUserPermissions(adminResult.userProfile);
          setUser(normalized);
          setAuthStatus(deriveDiagnosticStateFromUser(normalized));
          setAuthError(null);
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
          } catch {
            // ignore
          }
          return;
        }
        await firebaseSignOut(auth).catch(() => {});
        setFirebaseUser(null);
        setUser(null);
        setAuthStatus('access_denied');
        const adminMsg =
          adminResult.statusMessage ||
          'Autorisation Administrateur Système refusée.';
        setAuthError(adminMsg);
        throw new Error(adminMsg);
      }

      const resolution = await resolveAndRepairUserProfile(userCredential.user, {
        preferServer: true,
      });

      if (resolution.profile) {
        const normalized = normalizeUserPermissions(resolution.profile);
        if (
          normalized.status === 'suspended' ||
          normalized.status === 'disabled' ||
          normalized.status === 'rejected'
        ) {
          await firebaseSignOut(auth).catch(() => {});
          setFirebaseUser(null);
          setUser(null);
          try {
            localStorage.removeItem(STORAGE_KEY);
          } catch {
            // ignore
          }
          setAuthStatus(normalized.status);
          const statusMsg =
            normalized.status === 'suspended'
              ? 'Votre compte est suspendu par la Direction. Veuillez contacter l’administrateur.'
              : normalized.status === 'disabled'
                ? 'Votre compte a été désactivé par l’administration.'
                : 'Votre demande d’inscription a été rejetée.';
          setAuthError(statusMsg);
          throw new Error(statusMsg);
        }

        recordSessionLoginTimestamp(userCredential.user.uid);
        setUser(normalized);
        setAuthStatus(deriveDiagnosticStateFromUser(normalized));
        setAuthError(null);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
        } catch {
          // ignore
        }
        return;
      }

      const failState: AuthDiagnosticState =
        resolution.status === 'permission_denied'
          ? 'access_denied'
          : resolution.status === 'network_error'
            ? 'network_error'
            : 'profile_not_found';
      const failMessage =
        resolution.message ||
        'Profil utilisateur introuvable dans la base Firestore.';
      setUser(null);
      setAuthStatus(failState);
      setAuthError(failMessage);
      throw new Error(failMessage);
    },
    []
  );

  const signInWithBiometrics = useCallback(
    async (targetUser: AppUser, _options?: { biometricMethod?: string }) => {
      if (!targetUser || !targetUser.uid) {
        throw new Error('Profil utilisateur invalide pour la connexion biométrique.');
      }

      let authoritativeProfile: AppUser | null = null;

      if (isFirebaseConfigured && auth) {
        if (!auth.currentUser || auth.currentUser.uid !== targetUser.uid) {
          throw new Error(
            'Session Firebase active requise : reconnectez-vous avec votre email et mot de passe pour réactiver le déverrouillage biométrique sur cet appareil.'
          );
        }
        const serverProfile = await getUserProfile(targetUser.uid, {
          preferServer: true,
        }).catch(() => null);
        authoritativeProfile =
          serverProfile || getSafeOfflineCachedProfile(targetUser.uid);
      } else {
        authoritativeProfile = targetUser;
      }

      if (!authoritativeProfile) {
        throw new Error(
          'Impossible de vérifier vos droits actuels depuis Firestore. Connectez-vous avec votre mot de passe.'
        );
      }

      const normalized = normalizeUserPermissions(authoritativeProfile);
      if (
        normalized.status === 'suspended' ||
        normalized.status === 'disabled' ||
        normalized.status === 'rejected' ||
        !normalized.isApproved
      ) {
        throw new Error(
          'Votre compte est suspendu, désactivé ou non approuvé par la Direction.'
        );
      }

      recordSessionLoginTimestamp(normalized.uid);
      setUser(normalized);
      setAuthStatus(deriveDiagnosticStateFromUser(normalized));
      setAuthError(null);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
      } catch {
        // ignore
      }
      setIsLoading(false);
    },
    []
  );

  const signOut = useCallback(async () => {
    const activeUid = auth?.currentUser?.uid || user?.uid;
    if (activeUid) {
      clearSessionLoginTimestamp(activeUid);
    }
    try {
      if (isFirebaseConfigured && auth) {
        await firebaseSignOut(auth);
      }
    } catch {
      // ignore
    }
    setUser(null);
    setFirebaseUser(null);
    setAuthError(null);
    setAuthStatus('unauthenticated');
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }, [user?.uid]);

  // Surveillance active de l'expiration d'inactivité et de la directive de reconnexion forcée
  useEffect(() => {
    if (!user?.uid) return;

    let lastActivityAt = Date.now();
    const markActivity = () => {
      lastActivityAt = Date.now();
    };

    const enforcePolicies = async () => {
      const policy = await loadSecurityPolicy().catch(() => getCachedSecurityPolicy());
      if (
        isSessionInvalidatedByForceReauth({
          uid: user.uid,
          policy,
          firebaseLastSignInTime: firebaseUser?.metadata?.lastSignInTime,
        })
      ) {
        await recordAuditLog({
          action: 'Déconnexion forcée par politique de sécurité',
          category: 'security',
          severity: 'warning',
          details: `Session révoquée pour ${user.displayName} suite à une directive globale de reconnexion.`,
          actorName: user.displayName,
          actorRole: user.role,
          actorUid: user.uid,
        }).catch(() => {});
        await signOut();
        setAuthError('Votre session a été révoquée par une directive de sécurité. Veuillez vous reconnecter.');
        return;
      }

      const timeoutMs = policy.sessionTimeoutMin * 60_000;
      if (Date.now() - lastActivityAt >= timeoutMs) {
        await recordAuditLog({
          action: 'Expiration automatique de session (inactivité)',
          category: 'security',
          severity: 'info',
          details: `Session de ${user.displayName} expirée après ${policy.sessionTimeoutMin} minutes d'inactivité.`,
          actorName: user.displayName,
          actorRole: user.role,
          actorUid: user.uid,
        }).catch(() => {});
        await signOut();
        setAuthError(
          `Session expirée après ${policy.sessionTimeoutMin} minutes d'inactivité. Veuillez vous reconnecter.`
        );
      }
    };

    const activityEvents = ['mousedown', 'keydown', 'touchstart', 'scroll'];
    if (typeof window !== 'undefined') {
      activityEvents.forEach((evt) => window.addEventListener(evt, markActivity, { passive: true }));
    }

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void enforcePolicies();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    const intervalId = setInterval(() => {
      void enforcePolicies();
    }, 30_000);

    return () => {
      clearInterval(intervalId);
      if (typeof window !== 'undefined') {
        activityEvents.forEach((evt) => window.removeEventListener(evt, markActivity));
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [user?.uid, user?.displayName, user?.role, firebaseUser?.metadata?.lastSignInTime, signOut]);

  const resetPassword = useCallback(async (emailInput: string) => {
    const normalizedEmail = normalizeLoginEmail(emailInput || '');
    if (!normalizedEmail) {
      throw new Error('Veuillez saisir votre adresse email.');
    }

    if (isFirebaseConfigured && auth) {
      try {
        await sendPasswordResetEmail(auth, normalizedEmail);
      } catch (err: unknown) {
        const mapped = classifyAndMapAuthError(err, { phase: 'reset' });
        throw new Error(mapped.message);
      }
    } else {
      throw new Error('Service de réinitialisation indisponible hors-ligne.');
    }
  }, []);

  const confirmResetPassword = useCallback(
    async (oobCode: string, newPassword: string) => {
      if (!oobCode.trim()) {
        throw new Error('Le code de réinitialisation est requis.');
      }
      if (!newPassword || newPassword.length < 6) {
        throw new Error('Le nouveau mot de passe doit contenir au moins 6 caractères.');
      }

      if (isFirebaseConfigured && auth) {
        try {
          await confirmPasswordReset(auth, oobCode.trim(), newPassword);
        } catch (err: unknown) {
          const mapped = classifyAndMapAuthError(err, { phase: 'reset' });
          throw new Error(mapped.message);
        }
      } else {
        throw new Error('Service de réinitialisation indisponible hors-ligne.');
      }
    },
    []
  );

  const registerPublicUser = useCallback(
    async (input: PublicRegistrationFormInput) => {
      const normalizedEmail = normalizeLoginEmail(input.email);
      let uid = `candidate-${Date.now()}`;

      if (isFirebaseConfigured && auth) {
        try {
          const cred = await createUserWithEmailAndPassword(
            auth,
            normalizedEmail,
            input.password
          );
          uid = cred.user.uid;
        } catch (err: unknown) {
          const mapped = classifyAndMapAuthError(err, { phase: 'register' });
          throw new Error(mapped.message);
        }
      }

      const pendingData: PendingUserProfileInput = {
        fullName: `${input.firstName} ${input.lastName}`.trim(),
        firstName: input.firstName,
        lastName: input.lastName,
        postName: input.postName || '',
        gender: input.gender || 'M',
        dateOfBirth: '2000-01-01',
        placeOfBirth: input.province || 'Nord-Kivu',
        avenue: '',
        neighborhood: '',
        commune: '',
        province: input.province || 'Nord-Kivu',
        nationality: 'Congolaise',
        profession: input.profession || 'Commerçant',
        identityDocument: 'Carte d électeur',
        phone: input.phone,
        email: normalizedEmail,
        requestedRole: input.requestedRole,
        agencyId: input.agencyId || (input.requestedRole === 'abonne' ? 'agence-goma-centre' : null),
        photoURL: input.photoURL || null,
      };

      try {
        await createPendingUserProfile(uid, pendingData);
      } catch (err: unknown) {
        const mapped = classifyAndMapAuthError(err, { phase: 'register' });
        throw new Error(mapped.message);
      } finally {
        if (isFirebaseConfigured && auth) {
          try {
            await firebaseSignOut(auth);
          } catch {
            // ignore
          }
        }
      }

      setUser(null);
      setFirebaseUser(null);
      setAuthStatus('unauthenticated');
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore
      }
    },
    []
  );

  const updateProfilePhoto = useCallback(
    async (photoDataUrl: string | null) => {
      if (!user) return;
      const updatedUser: AppUser = {
        ...user,
        photoURL: photoDataUrl || undefined,
        updatedAt: Date.now(),
      };
      setUser(updatedUser);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedUser));
      } catch {
        // ignore
      }
      try {
        await dexieDb.users.update(user.uid, {
          photoURL: photoDataUrl || null,
          updatedAt: Date.now(),
        });
      } catch {
        // ignore
      }
      notifyUserDirectoryUpdated(updatedUser);

      try {
        const rawManaged = localStorage.getItem('ets_amani_local_managed_users');
        if (rawManaged) {
          const list = JSON.parse(rawManaged);
          if (Array.isArray(list)) {
            const idx = list.findIndex((item: { uid?: string }) => item?.uid === user.uid);
            if (idx >= 0) {
              list[idx] = { ...list[idx], photoURL: photoDataUrl || null };
              localStorage.setItem('ets_amani_local_managed_users', JSON.stringify(list));
            }
          }
        }
      } catch {
        // ignore
      }

      if (isFirebaseConfigured && user.uid) {
        try {
          await updateUserProfile(user.uid, {
            photoURL: photoDataUrl || null,
          });
        } catch (err) {
          console.warn('[Ets AMANI] Mise à jour photo profil Firestore reportée (mode hors-ligne) :', err);
        }

        if (auth?.currentUser && (!photoDataUrl || photoDataUrl.length < 2000)) {
          try {
            await updateProfile(auth.currentUser, {
              photoURL: photoDataUrl || '',
            });
          } catch {
            // Data URLs > 2KB are stored in Firestore & local cache
          }
        }
      }
    },
    [user]
  );

  const updateBasicProfile = useCallback(
    async (input: {
      displayName?: string;
      email?: string;
      phone?: string;
      photoURL?: string | null;
    }): Promise<{ success: boolean; message: string }> => {
      if (!user) {
        return { success: false, message: 'Aucun utilisateur connecté.' };
      }

      const trimmedName =
        input.displayName !== undefined ? input.displayName.trim() : user.displayName;
      if (!trimmedName || trimmedName.length < 2) {
        return {
          success: false,
          message: 'Le nom d utilisateur doit comporter au moins 2 caractères.',
        };
      }

      let newEmail = user.email;
      const isAdminAccount =
        user.role === 'administrateur_systeme' ||
        isReferenceSystemAdminEmail(user.email);

      if (input.email !== undefined) {
        const candidateEmail = normalizeLoginEmail(input.email);
        if (
          isAdminAccount &&
          candidateEmail !== REFERENCE_SYSTEM_ADMIN_EMAIL.toLowerCase()
        ) {
          return {
            success: false,
            message:
              "L'adresse email du compte administrateur système racine est protégée et certifiée.",
          };
        }
        if (candidateEmail && candidateEmail !== user.email) {
          const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
          if (!emailRegex.test(candidateEmail)) {
            return {
              success: false,
              message: 'Format d adresse email non valide.',
            };
          }
          newEmail = candidateEmail;
        }
      }

      const newPhone =
        input.phone !== undefined ? input.phone.trim() : user.phone;
      const newPhoto =
        input.photoURL !== undefined
          ? input.photoURL || undefined
          : user.photoURL;

      const updatedUser: AppUser = {
        ...user,
        displayName: trimmedName,
        email: newEmail,
        phone: newPhone,
        photoURL: newPhoto,
        updatedAt: Date.now(),
      };

      setUser(updatedUser);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedUser));
      } catch {
        // ignore
      }
      try {
        await dexieDb.users.update(user.uid, {
          displayName: trimmedName,
          email: newEmail || null,
          phone: newPhone || null,
          photoURL: newPhoto || null,
          updatedAt: Date.now(),
        });
      } catch {
        // ignore
      }
      notifyUserDirectoryUpdated(updatedUser);

      try {
        const rawManaged = localStorage.getItem('ets_amani_local_managed_users');
        if (rawManaged) {
          const list = JSON.parse(rawManaged);
          if (Array.isArray(list)) {
            const idx = list.findIndex((item: { uid?: string }) => item?.uid === user.uid);
            if (idx >= 0) {
              list[idx] = {
                ...list[idx],
                displayName: trimmedName,
                email: newEmail || null,
                phone: newPhone || null,
                photoURL: newPhoto || null,
                updatedAt: Date.now(),
              };
              localStorage.setItem(
                'ets_amani_local_managed_users',
                JSON.stringify(list)
              );
            }
          }
        }
      } catch {
        // ignore
      }

      if (isFirebaseConfigured && user.uid) {
        // N'envoyer que les champs autorisés par firestore.rules pour le propriétaire
        try {
          await updateUserProfile(user.uid, {
            displayName: trimmedName,
            phone: newPhone || null,
            photoURL: newPhoto || null,
          });
        } catch (err) {
          console.warn(
            '[Ets AMANI] Mise à jour profil Firestore différée (hors ligne) :',
            err
          );
        }

        if (auth?.currentUser) {
          try {
            await updateProfile(auth.currentUser, {
              displayName: trimmedName,
              photoURL:
                !newPhoto || newPhoto.length < 2000 ? newPhoto || '' : '',
            });
          } catch {
            // ignore
          }

          if (
            newEmail &&
            newEmail !== auth.currentUser.email &&
            !isAdminAccount
          ) {
            try {
              await updateEmail(auth.currentUser, newEmail);
            } catch (err) {
              console.warn(
                '[Ets AMANI] Note sur mise à jour email Auth :',
                err
              );
            }
          }
        }
      }

      try {
        void recordAuditLog({
          action: 'Mise à jour des informations de profil',
          category: 'security',
          severity: 'info',
          details: `Modification des informations du compte (${trimmedName})`,
          actorName: trimmedName,
          actorRole: user.role || 'Utilisateur',
          actorUid: user.uid,
        });
      } catch {
        // ignore
      }

      return {
        success: true,
        message: 'Vos informations de profil ont été mises à jour avec succès.',
      };
    },
    [user]
  );

  const refreshUser = useCallback(async (): Promise<AppUser | null> => {
    const targetUid = auth?.currentUser?.uid || user?.uid;
    if (!targetUid || !isFirebaseConfigured) {
      return user;
    }

    try {
      const fresh = await getUserProfile(targetUid, { preferServer: true });
      if (fresh) {
        const normalized = normalizeUserPermissions(fresh);
        setUser(normalized);
        setAuthStatus(deriveDiagnosticStateFromUser(normalized));
        setAuthError(null);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
        } catch {
          // ignore
        }
        return normalized;
      }
    } catch (err) {
      const mapped = classifyAndMapAuthError(err, { phase: 'profile' });
      setAuthError(mapped.message);
    }
    return null;
  }, [user]);

  const value = useMemo<AuthContextValue>(() => {
    const rawRole = user?.role || '';
    const normalizedRole = rawRole.trim().toLowerCase();
    const isSuspendedOrDisabled =
      user?.status === 'suspended' ||
      user?.status === 'disabled' ||
      user?.status === 'rejected';

    const isPrivileged =
      (normalizedRole === 'administrateur_systeme' ||
        normalizedRole === 'directeur_general') &&
      !isSuspendedOrDisabled &&
      user?.isApproved === true;

    const canAccessProtectedModules =
      !!user &&
      !isSuspendedOrDisabled &&
      user.isApproved === true &&
      (user.status === 'active' || user.status === 'approved');

    const hasPermission = (permission: string) => {
      if (!user || isSuspendedOrDisabled || !user.isApproved) return false;
      if (normalizedRole === 'administrateur_agence' && permission === 'registrations.validate') {
        return false;
      }
      if (isPrivileged) return true;
      if (user.permissions?.includes('*') || user.permissions?.includes(permission)) return true;
      return false;
    };

    return {
      user,
      firebaseUser,
      isAuthenticated: !!user,
      isLoading,
      authStatus,
      authError,
      clearAuthError,
      role: (normalizedRole || null) as UserRole | null,
      isAdministrateurSysteme: normalizedRole === 'administrateur_systeme',
      isDirecteurGeneral: normalizedRole === 'directeur_general',
      isAdministrateurAgence: normalizedRole === 'administrateur_agence',
      isAgent: normalizedRole === 'agent',
      isClient: normalizedRole === 'client',
      isAbonne: normalizedRole === 'abonne',
      canAccessProtectedModules,
      hasPermission,
      signIn,
      signInWithBiometrics,
      signOut,
      resetPassword,
      confirmResetPassword,
      registerPublicUser,
      updateProfilePhoto,
      updateBasicProfile,
      refreshUser,
    };
  }, [
    user,
    firebaseUser,
    isLoading,
    authStatus,
    authError,
    clearAuthError,
    signIn,
    signInWithBiometrics,
    signOut,
    resetPassword,
    confirmResetPassword,
    registerPublicUser,
    updateProfilePhoto,
    updateBasicProfile,
    refreshUser,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth doit être utilisé à l intérieur de AuthProvider');
  }
  return ctx;
}
