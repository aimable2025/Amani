import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  setDoc,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { classifyAndMapAuthError, extractFirebaseErrorCode } from '../utils/authErrorMessages';
import type {
  AccountStatus,
  AppUser,
  PublicRegistrationRole,
  RegistrationStatus,
  ServiceAssignment,
  UserCategory,
  UserFunction,
  UserRole,
} from '../types/auth';

const USERS_COLLECTION = 'users';

export interface FirestoreUserProfile {
  uid: string;
  displayName: string;
  email?: string | null;
  phone?: string | null;
  phoneNumber?: string | null;
  photoURL?: string | null;
  requestedRole?: PublicRegistrationRole;
  category: UserCategory;
  role: UserRole;
  function?: UserFunction;
  functions?: UserFunction[];
  serviceAssignments?: ServiceAssignment[];
  multiServiceEnabled?: boolean;
  authorizedAgencyIds?: string[];
  mobilityScope?: 'single_agency' | 'multi_agency';
  agencyId?: string | null;
  status: AccountStatus;
  isApproved: boolean;
  permissions: string[];
  lastName?: string;
  postName?: string;
  firstName?: string;
  gender?: string;
  dateOfBirth?: string;
  placeOfBirth?: string;
  avenue?: string;
  neighborhood?: string;
  commune?: string;
  province?: string;
  nationality?: string;
  profession?: string;
  identityDocument?: string;
  registrationStatus?: RegistrationStatus;
  reviewedBy?: string;
  reviewedAt?: unknown;
  approvedBy?: string;
  approvedAt?: unknown;
  rejectedBy?: string;
  rejectedAt?: unknown;
  rejectionReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  createdBy?: string;
}

export function mapFirestoreToAppUser(
  uid: string,
  data: Partial<FirestoreUserProfile> & Record<string, unknown>
): AppUser {
  const createdAt = getTimestampValue(data.createdAt) || Date.now();
  const updatedAt = getTimestampValue(data.updatedAt) || Date.now();

  return {
    uid: typeof data.uid === 'string' && data.uid ? data.uid : uid,
    displayName: typeof data.displayName === 'string' && data.displayName ? data.displayName : 'Utilisateur',
    email: typeof data.email === 'string' && data.email ? data.email.trim().toLowerCase() : undefined,
    phone: typeof data.phone === 'string' && data.phone ? data.phone : undefined,
    phoneNumber: typeof data.phoneNumber === 'string' && data.phoneNumber ? data.phoneNumber : undefined,
    photoURL: typeof data.photoURL === 'string' && data.photoURL ? data.photoURL : undefined,
    requestedRole: data.requestedRole,
    registrationStatus: data.registrationStatus,
    reviewedBy: typeof data.reviewedBy === 'string' ? data.reviewedBy : undefined,
    reviewedAt: getTimestampValue(data.reviewedAt) || undefined,
    approvedBy: typeof data.approvedBy === 'string' ? data.approvedBy : undefined,
    approvedAt: getTimestampValue(data.approvedAt) || undefined,
    rejectedBy: typeof data.rejectedBy === 'string' ? data.rejectedBy : undefined,
    rejectedAt: getTimestampValue(data.rejectedAt) || undefined,
    rejectionReason: typeof data.rejectionReason === 'string' ? data.rejectionReason : undefined,
    multiServiceEnabled: data.multiServiceEnabled === true,
    category: (data.category || 'client') as UserCategory,
    role: (data.role || 'client') as UserRole,
    function: data.function as UserFunction | undefined,
    functions: Array.isArray(data.functions) ? (data.functions as UserFunction[]) : undefined,
    serviceAssignments: Array.isArray(data.serviceAssignments)
      ? (data.serviceAssignments as ServiceAssignment[])
      : undefined,
    agencyId: data.agencyId ?? null,
    authorizedAgencyIds: Array.isArray(data.authorizedAgencyIds)
      ? (data.authorizedAgencyIds as string[])
      : undefined,
    mobilityScope:
      data.mobilityScope === 'multi_agency' || data.mobilityScope === 'single_agency'
        ? data.mobilityScope
        : undefined,
    status: (data.status || 'pending') as AccountStatus,
    isApproved: data.isApproved === true,
    permissions: Array.isArray(data.permissions) ? (data.permissions as string[]) : [],
    createdAt,
    updatedAt,
  };
}

function isOfflineOrUnavailableError(error: unknown): boolean {
  const code = extractFirebaseErrorCode(error);
  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return true;
  }
  const msg = error instanceof Error ? error.message.toLowerCase() : '';
  return msg.includes('offline') || msg.includes('network');
}

export async function getUserProfile(
  uid: string,
  options?: { preferServer?: boolean }
): Promise<AppUser | null> {
  const reference = doc(db, USERS_COLLECTION, uid);
  const preferServer = options?.preferServer !== false;
  const isOnline =
    typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
      ? navigator.onLine
      : true;

  let snapshot;
  if (preferServer && isOnline && typeof getDocFromServer === 'function') {
    try {
      snapshot = await getDocFromServer(reference);
    } catch (serverError) {
      if (isOfflineOrUnavailableError(serverError)) {
        snapshot = await getDoc(reference);
      } else {
        throw serverError;
      }
    }
  } else {
    snapshot = await getDoc(reference);
  }

  if (!snapshot.exists()) {
    return null;
  }

  const data = snapshot.data() as Partial<FirestoreUserProfile> & Record<string, unknown>;
  return mapFirestoreToAppUser(uid, data);
}

export interface ProfileResolutionResult {
  status:
    | 'found'
    | 'repaired_from_legacy'
    | 'not_found'
    | 'ambiguous'
    | 'permission_denied'
    | 'network_error';
  profile: AppUser | null;
  message?: string;
}

/**
 * Résout le profil Firestore lié à l'utilisateur Firebase authentifié.
 * N'autorise jamais une élévation automatique de privilège : seul un dossier public
 * `registrationRequests` en statut `pending` pour `client` ou `abonne` peut être reconstruit.
 */
export async function resolveAndRepairUserProfile(
  fbUser: {
    uid: string;
    email?: string | null;
    displayName?: string | null;
    phoneNumber?: string | null;
  },
  options?: { preferServer?: boolean }
): Promise<ProfileResolutionResult> {
  try {
    const existing = await getUserProfile(fbUser.uid, options);
    if (existing) {
      return { status: 'found', profile: existing };
    }

    // Compatibilité non destructive : vérifier si une ancienne demande publique existe pour cet UID
    try {
      const legacyReqQuery = query(
        collection(db, 'registrationRequests'),
        where('uid', '==', fbUser.uid)
      );
      const legacySnap = await getDocs(legacyReqQuery);
      if (legacySnap.docs.length === 1) {
        const reqData = legacySnap.docs[0].data() as Record<string, unknown>;
        const requestedRole = reqData.requestedRole;
        const reqStatus = reqData.status;
        if (
          (requestedRole === 'client' || requestedRole === 'abonne') &&
          reqStatus === 'pending'
        ) {
          const fallbackAgency =
            requestedRole === 'abonne'
              ? typeof reqData.agencyId === 'string' && reqData.agencyId
                ? reqData.agencyId
                : 'agence-goma-centre'
              : null;

          const repairedPayload: Record<string, unknown> = {
            uid: fbUser.uid,
            displayName:
              (typeof reqData.fullName === 'string' && reqData.fullName) ||
              (typeof reqData.displayName === 'string' && reqData.displayName) ||
              fbUser.displayName ||
              'Utilisateur',
            email: fbUser.email ? fbUser.email.trim().toLowerCase() : null,
            phone:
              (typeof reqData.phone === 'string' && reqData.phone) ||
              fbUser.phoneNumber ||
              '',
            requestedRole,
            category: requestedRole,
            role: requestedRole,
            agencyId: fallbackAgency,
            status: 'pending' as AccountStatus,
            isApproved: false,
            permissions: [],
            registrationStatus: 'pending' as RegistrationStatus,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          await setDoc(doc(db, USERS_COLLECTION, fbUser.uid), repairedPayload);
          const repaired = await getUserProfile(fbUser.uid, options);
          if (repaired) {
            return { status: 'repaired_from_legacy', profile: repaired };
          }
        }
      } else if (legacySnap.docs.length > 1) {
        return {
          status: 'ambiguous',
          profile: null,
          message:
            "Plusieurs demandes d'inscription correspondent à ce compte. Contactez l'Administrateur Système pour vérification.",
        };
      }
    } catch {
      // Ne pas masquer un profil manquant si registrationRequests n'est pas lisible
    }

    return {
      status: 'not_found',
      profile: null,
      message: `Votre compte d'authentification est valide, mais votre profil Firestore (users/${fbUser.uid}) est introuvable. Contactez l'Administrateur Système pour finaliser ou réconcilier votre profil.`,
    };
  } catch (error) {
    const mapped = classifyAndMapAuthError(error, { phase: 'profile' });
    if (mapped.state === 'access_denied') {
      return {
        status: 'permission_denied',
        profile: null,
        message: mapped.message,
      };
    }
    if (mapped.isNetworkError) {
      return {
        status: 'network_error',
        profile: null,
        message: mapped.message,
      };
    }
    return {
      status: 'not_found',
      profile: null,
      message: mapped.message,
    };
  }
}

export interface PendingUserProfileInput {
  fullName: string;
  requestedRole: PublicRegistrationRole;
  lastName: string;
  postName: string;
  firstName: string;
  gender: string;
  dateOfBirth: string;
  placeOfBirth: string;
  avenue: string;
  neighborhood: string;
  commune: string;
  province: string;
  nationality: string;
  profession: string;
  identityDocument: string;
  phone: string;
  email: string;
  profilePhoto?: File;
  photoURL?: string | null;
  agencyId?: string | null;
}

export async function compressImageToDataUrl(
  file: File,
  maxDimension = 256,
  quality = 0.82
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        reject(new Error('Impossible de lire le fichier image.'));
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          let width = img.width;
          let height = img.height;
          if (width > maxDimension || height > maxDimension) {
            if (width >= height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(result);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve(dataUrl);
        } catch {
          resolve(result);
        }
      };
      img.onerror = () => resolve(result);
      img.src = result;
    };
    reader.onerror = () => reject(new Error('Erreur de lecture de la photo.'));
    reader.readAsDataURL(file);
  });
}

export async function createPendingUserProfile(
  uid: string,
  input: PendingUserProfileInput
): Promise<void> {
  const reference = doc(db, USERS_COLLECTION, uid);
  const isClient = input.requestedRole === 'client';
  const agencyId = isClient ? null : input.agencyId ?? null;

  let resolvedPhotoUrl = input.photoURL ?? null;
  if (!resolvedPhotoUrl && input.profilePhoto) {
    try {
      resolvedPhotoUrl = await compressImageToDataUrl(input.profilePhoto);
    } catch {
      resolvedPhotoUrl = null;
    }
  }

  const profile: Record<string, unknown> = {
    uid,
    displayName: input.fullName.trim() || 'Utilisateur',
    email: input.email ? input.email.trim().toLowerCase() : null,
    phone: input.phone.trim(),
    photoURL: resolvedPhotoUrl,
    requestedRole: input.requestedRole,
    category: input.requestedRole,
    role: input.requestedRole,
    agencyId,
    status: 'pending' as AccountStatus,
    isApproved: false,
    permissions: [],
    lastName: input.lastName.trim(),
    postName: input.postName.trim(),
    firstName: input.firstName.trim(),
    gender: input.gender.trim(),
    dateOfBirth: input.dateOfBirth.trim(),
    placeOfBirth: input.placeOfBirth.trim(),
    avenue: input.avenue.trim(),
    neighborhood: input.neighborhood.trim(),
    commune: input.commune.trim(),
    province: input.province.trim(),
    nationality: input.nationality.trim(),
    profession: input.profession.trim(),
    identityDocument: input.identityDocument.trim(),
    registrationStatus: 'pending' as RegistrationStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(reference, profile);
}

function getTimestampValue(value: unknown): number {
  if (!value) {
    return 0;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (value instanceof Date) {
    return value.getTime();
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'toMillis' in value &&
    typeof (value as { toMillis?: unknown }).toMillis === 'function'
  ) {
    try {
      return (value as { toMillis: () => number }).toMillis();
    } catch {
      return 0;
    }
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'seconds' in value
  ) {
    const seconds = (value as { seconds?: unknown }).seconds;
    if (typeof seconds === 'number' && Number.isFinite(seconds)) {
      return seconds * 1000;
    }
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

export async function getPendingRegistrationRequests(): Promise<FirestoreUserProfile[]> {
  try {
    const usersReference = collection(db, USERS_COLLECTION);
    const pendingQuery = query(
      usersReference,
      where('registrationStatus', 'in', ['pending', 'under_review'])
    );
    const snapshot = await getDocs(pendingQuery);
    const registrations = snapshot.docs
      .map((document) => {
        const data = document.data() as FirestoreUserProfile;
        return {
          ...data,
          uid: data.uid || document.id,
        };
      })
      .filter(
        (registration) =>
          registration.requestedRole === 'client' ||
          registration.requestedRole === 'abonne'
      )
      .filter(
        (registration) =>
          registration.registrationStatus === 'pending' ||
          registration.registrationStatus === 'under_review'
      )
      .sort(
        (a, b) =>
          getTimestampValue(b.createdAt) - getTimestampValue(a.createdAt)
      );

    return registrations;
  } catch (error) {
    console.warn('Ets AMANI - Erreur getPendingRegistrationRequests, retour fallback vide:', error);
    return [];
  }
}

function assertCanProcessRegistration(reviewerUid: string, actorRole?: UserRole | string): void {
  let effectiveRole = actorRole ? actorRole.trim().toLowerCase() : '';
  if (!effectiveRole && typeof localStorage !== 'undefined') {
    try {
      const rawSession = localStorage.getItem('ets_amani_session_user');
      if (rawSession) {
        const parsed = JSON.parse(rawSession) as { uid?: string; role?: string };
        if (parsed?.uid === reviewerUid && typeof parsed?.role === 'string') {
          effectiveRole = parsed.role.trim().toLowerCase();
        }
      }
    } catch {
      // ignore
    }
  }
  if (effectiveRole === 'administrateur_agence') {
    throw new Error(
      "Accès refusé : l'Administrateur d'Agence n'est plus autorisé à évaluer, valider ou rejeter les inscriptions."
    );
  }
  if (
    effectiveRole &&
    effectiveRole !== 'administrateur_systeme' &&
    effectiveRole !== 'directeur_general'
  ) {
    throw new Error(
      "Accès refusé : seul le Directeur Général ou l'Administrateur Système peut statuer sur une inscription."
    );
  }
}

export async function markRegistrationUnderReview(
  uid: string,
  reviewerUid: string,
  actorRole?: UserRole | string
): Promise<void> {
  assertCanProcessRegistration(reviewerUid, actorRole);
  const reference = doc(db, USERS_COLLECTION, uid);
  await updateDoc(reference, {
    registrationStatus: 'under_review',
    reviewedBy: reviewerUid,
    reviewedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function approveRegistration(
  uid: string,
  approverUid: string,
  actorRole?: UserRole | string
): Promise<void> {
  assertCanProcessRegistration(approverUid, actorRole);
  const reference = doc(db, USERS_COLLECTION, uid);
  await updateDoc(reference, {
    status: 'active',
    isApproved: true,
    registrationStatus: 'approved',
    approvedBy: approverUid,
    approvedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function rejectRegistration(
  uid: string,
  reviewerUid: string,
  rejectionReason?: string,
  actorRole?: UserRole | string
): Promise<void> {
  assertCanProcessRegistration(reviewerUid, actorRole);
  const reference = doc(db, USERS_COLLECTION, uid);
  await updateDoc(reference, {
    status: 'rejected',
    isApproved: false,
    registrationStatus: 'rejected',
    rejectedBy: reviewerUid,
    rejectedAt: serverTimestamp(),
    rejectionReason: rejectionReason?.trim() || 'Demande d inscription rejetée.',
    updatedAt: serverTimestamp(),
  });
}

export async function getRegistrationRequestsByRole(
  role: PublicRegistrationRole
): Promise<FirestoreUserProfile[]> {
  const usersReference = collection(db, USERS_COLLECTION);
  const registrationsQuery = query(
    usersReference,
    where('requestedRole', '==', role)
  );
  const snapshot = await getDocs(registrationsQuery);
  return snapshot.docs
    .map((document) => ({
      ...(document.data() as FirestoreUserProfile),
      uid: (document.data() as FirestoreUserProfile).uid || document.id,
    }))
    .sort(
      (a, b) =>
        getTimestampValue(b.createdAt) - getTimestampValue(a.createdAt)
    );
}

export async function updateUserProfile(
  uid: string,
  changes: Partial<Omit<FirestoreUserProfile, 'uid'>>
): Promise<void> {
  const reference = doc(db, USERS_COLLECTION, uid);
  await updateDoc(reference, {
    ...changes,
    updatedAt: serverTimestamp(),
  });
}
