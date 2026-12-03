import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db as firestoreDb, isFirebaseConfigured } from '../lib/firebase';

export interface SecurityPolicyConfig {
  forceReauth: boolean;
  forceReauthIssuedAt: number | null;
  twoFactorEnforced: boolean;
  sessionTimeoutMin: number;
  updatedAt: number;
  updatedByUid?: string;
}

export const SECURITY_POLICY_STORAGE_KEY = 'ets_amani_security_policy';
const SESSION_LOGIN_AT_PREFIX = 'ets_amani_session_login_at_';

export const DEFAULT_SECURITY_POLICY: SecurityPolicyConfig = {
  forceReauth: false,
  forceReauthIssuedAt: null,
  twoFactorEnforced: false,
  sessionTimeoutMin: 60,
  updatedAt: 0,
};

function clampTimeoutMin(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 60;
  return Math.max(5, Math.min(480, Math.round(num)));
}

export function normalizeSecurityPolicy(
  raw: Partial<SecurityPolicyConfig> | null | undefined
): SecurityPolicyConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SECURITY_POLICY };
  }
  return {
    forceReauth: Boolean(raw.forceReauth),
    forceReauthIssuedAt:
      typeof raw.forceReauthIssuedAt === 'number' && Number.isFinite(raw.forceReauthIssuedAt)
        ? raw.forceReauthIssuedAt
        : null,
    twoFactorEnforced: Boolean(raw.twoFactorEnforced),
    sessionTimeoutMin: clampTimeoutMin(raw.sessionTimeoutMin),
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    updatedByUid: typeof raw.updatedByUid === 'string' ? raw.updatedByUid : undefined,
  };
}

export function getCachedSecurityPolicy(): SecurityPolicyConfig {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SECURITY_POLICY_STORAGE_KEY);
      if (raw) {
        return normalizeSecurityPolicy(JSON.parse(raw));
      }
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_SECURITY_POLICY };
}

export function cacheSecurityPolicy(policy: SecurityPolicyConfig): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SECURITY_POLICY_STORAGE_KEY, JSON.stringify(policy));
    }
  } catch {
    // ignore
  }
}

export async function loadSecurityPolicy(): Promise<SecurityPolicyConfig> {
  const cached = getCachedSecurityPolicy();
  if (!isFirebaseConfigured || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return cached;
  }

  try {
    const snap = await getDoc(doc(firestoreDb, 'systemControls', 'securityPolicy'));
    if (snap.exists()) {
      const remote = normalizeSecurityPolicy(snap.data() as Partial<SecurityPolicyConfig>);
      cacheSecurityPolicy(remote);
      return remote;
    }
  } catch {
    // Fallback silencieux sur le cache local si hors-ligne
  }

  return cached;
}

export async function saveSecurityPolicy(params: {
  forceReauth: boolean;
  twoFactorEnforced: boolean;
  sessionTimeoutMin: number;
  actorUid?: string;
}): Promise<SecurityPolicyConfig> {
  const prev = getCachedSecurityPolicy();
  const now = Date.now();
  const next: SecurityPolicyConfig = normalizeSecurityPolicy({
    forceReauth: params.forceReauth,
    forceReauthIssuedAt: params.forceReauth
      ? now
      : prev.forceReauthIssuedAt ?? null,
    twoFactorEnforced: params.twoFactorEnforced,
    sessionTimeoutMin: params.sessionTimeoutMin,
    updatedAt: now,
    updatedByUid: params.actorUid,
  });

  cacheSecurityPolicy(next);

  if (isFirebaseConfigured && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      await setDoc(
        doc(firestoreDb, 'systemControls', 'securityPolicy'),
        {
          forceReauth: next.forceReauth,
          forceReauthIssuedAt: next.forceReauthIssuedAt,
          twoFactorEnforced: next.twoFactorEnforced,
          sessionTimeoutMin: next.sessionTimeoutMin,
          updatedAt: next.updatedAt,
          ...(next.updatedByUid ? { updatedByUid: next.updatedByUid } : {}),
          updatedAtServer: serverTimestamp(),
        },
        { merge: true }
      );
    } catch {
      // Hors-ligne : conservé localement
    }
  }

  return next;
}

export function recordSessionLoginTimestamp(uid: string, timestamp = Date.now()): void {
  if (!uid) return;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${SESSION_LOGIN_AT_PREFIX}${uid}`, String(timestamp));
    }
  } catch {
    // ignore
  }
}

export function getSessionLoginTimestamp(uid: string): number | null {
  if (!uid) return null;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${SESSION_LOGIN_AT_PREFIX}${uid}`);
      if (raw) {
        const parsed = Number(raw);
        return Number.isFinite(parsed) ? parsed : null;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export function clearSessionLoginTimestamp(uid: string): void {
  if (!uid) return;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`${SESSION_LOGIN_AT_PREFIX}${uid}`);
    }
  } catch {
    // ignore
  }
}

export function isSessionInvalidatedByForceReauth(params: {
  uid: string;
  actorRole?: string;
  policy: SecurityPolicyConfig;
  firebaseLastSignInTime?: string | null;
}): boolean {
  const { uid, policy, firebaseLastSignInTime } = params;
  if (!policy.forceReauth || !policy.forceReauthIssuedAt) {
    return false;
  }

  // Ne pas auto-déconnecter l'administrateur système qui vient d'émettre la directive
  if (policy.updatedByUid && policy.updatedByUid === uid) {
    const localLoginAt = getSessionLoginTimestamp(uid);
    if (localLoginAt && localLoginAt <= policy.forceReauthIssuedAt && Date.now() - policy.forceReauthIssuedAt < 15000) {
      recordSessionLoginTimestamp(uid, policy.forceReauthIssuedAt + 1);
      return false;
    }
  }

  const localLoginAt = getSessionLoginTimestamp(uid);
  const fbSignInMs = firebaseLastSignInTime ? Date.parse(firebaseLastSignInTime) : NaN;
  const effectiveSessionStart = Number.isFinite(fbSignInMs)
    ? Math.max(fbSignInMs, localLoginAt ?? 0)
    : localLoginAt;

  if (!effectiveSessionStart) {
    return false;
  }

  return effectiveSessionStart < policy.forceReauthIssuedAt;
}
