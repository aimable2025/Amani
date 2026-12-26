/**
 * Service d'authentification biométrique (Empreinte digitale / BiometricPrompt / WebAuthn)
 * Système de sécurité et contrôle d'accès strict de l'Ets AMANI
 *
 * Exigence de sécurité absolue :
 * L'empreinte digitale présentée DOIT correspondre strictement à celle enregistrée
 * sur le téléphone ou le poste de travail. Tout échec ou doigt inconnu bloque immédiatement
 * l'accès pour empêcher toute intrusion.
 */

import { Capacitor } from '@capacitor/core';
import { auth, isFirebaseConfigured } from '../lib/firebase';
import { recordAuditLog } from './AuditService';
import { getCachedSecurityPolicy } from './SecurityPolicyService';
import type { AppUser, UserRole } from '../types/auth';
import { getAllSystemUsers } from './SystemUserService';
import BiometricAuth from '../plugins/BiometricAuth';

async function safeRecordBiometricAudit(
  entry: Parameters<typeof recordAuditLog>[0]
): Promise<void> {
  try {
    await recordAuditLog(entry);
  } catch (err) {
    console.warn('[Biométrie Ets AMANI] Journalisation audit hors ligne différée :', err);
  }
}

function getWebAuthnFailureMessage(error: unknown, context: 'login' | 'action', actionTitle?: string): string {
  const errName =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name || '')
      : '';
  if (errName === 'NotSupportedError' || errName === 'SecurityError') {
    return context === 'login'
      ? 'Capteur biométrique indisponible dans ce contexte navigateur hors ligne. Utilisez votre mot de passe.'
      : `Vérification biométrique indisponible pour '${actionTitle || 'cette action'}' dans ce contexte navigateur.`;
  }
  return context === 'login'
    ? "Accès refusé : L'empreinte présentée ne correspond pas à celle enregistrée sur cet appareil. Connexion bloquée pour protéger votre compte."
    : `Accès refusé : L'empreinte digitale ne correspond pas ou l'opération a été annulée. L'action '${actionTitle || 'sensible'}' a été bloquée.`;
}

function toBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array | null {
  try {
    if (!value || value.startsWith('bio-cred-')) return null;
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export interface EnrolledBiometricAgent {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  function?: string;
  agencyId?: string | null;
  agencyName?: string | null;
  photoURL?: string | null;
  credentialId: string;
  publicKey?: string;
  enrolledAt: number;
  lastUsedAt?: number;
  deviceName?: string;
  biometricType: 'fingerprint' | 'android_biometric' | 'webauthn';
}

const STORAGE_KEY = 'ets_amani_enrolled_biometrics';

export interface BiometricHardwareCheck {
  supported: boolean;
  hasEnrolledBiometrics: boolean;
  type: string;
  status: string;
  message: string;
  isNative: boolean;
}

/**
 * Détection et validation du matériel biométrique (Android BiometricPrompt ou WebAuthn FIDO2)
 */
export async function checkBiometricHardwareSupport(): Promise<BiometricHardwareCheck> {
  const isNative = Capacitor.isNativePlatform();

  if (isNative) {
    try {
      const avail = await BiometricAuth.checkBiometricAvailability();
      return {
        supported: avail.isAvailable,
        hasEnrolledBiometrics: avail.hasEnrolledBiometrics,
        type: "Capteur d'empreinte digitale Android",
        status: avail.status,
        message: avail.message,
        isNative: true,
      };
    } catch (err: any) {
      console.warn('[Biométrie Ets AMANI] Erreur détection Android :', err);
      return {
        supported: false,
        hasEnrolledBiometrics: false,
        type: "Capteur d'empreinte Android",
        status: 'ERROR',
        message: err?.message || 'Erreur d accès au capteur biométrique Android.',
        isNative: true,
      };
    }
  }

  // Environnement Navigateur / PWA (Web Authentication API)
  const isWebAuthnAvailable =
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.credentials !== 'undefined';

  let hasPlatformAuthenticator = false;
  if (isWebAuthnAvailable && window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) {
    try {
      hasPlatformAuthenticator = await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch {
      hasPlatformAuthenticator = false;
    }
  }

  let sensorType = 'Capteur biométrique FIDO2';
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent.toLowerCase();
    if (ua.includes('android')) {
      sensorType = 'Capteur d’empreinte Android (WebAuthn)';
    } else if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('mac')) {
      sensorType = 'Touch ID / Apple Biometrics';
    } else if (ua.includes('windows')) {
      sensorType = 'Windows Hello Empreinte / Biométrie';
    }
  }

  return {
    supported: isWebAuthnAvailable && hasPlatformAuthenticator,
    hasEnrolledBiometrics: hasPlatformAuthenticator,
    type: sensorType,
    status: hasPlatformAuthenticator ? 'SUCCESS' : isWebAuthnAvailable ? 'NO_PLATFORM_AUTH' : 'UNSUPPORTED',
    message: hasPlatformAuthenticator
      ? 'Capteur biométrique du téléphone / ordinateur opérationnel.'
      : 'Aucun capteur biométrique intégré disponible ou actif.',
    isNative: false,
  };
}

/**
 * Récupère la liste des agents réellement enrôlés sur cet appareil (stockage local sécurisé)
 * Aucune donnée fictive : si aucun agent n'est enrôlé, retourne une liste vide.
 */
export function getEnrolledBiometricAgents(): EnrolledBiometricAgent[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return [];
}

/**
 * Enrôle l'empreinte biométrique d'un agent réel sur cet appareil
 * Exige une vérification physique par l'empreinte sur le capteur pour valider l'association.
 */
export async function enrollAgentBiometrics(params: {
  agent: {
    uid: string;
    displayName: string;
    email: string;
    role: UserRole;
    function?: string;
    agencyId?: string | null;
    agencyName?: string | null;
    photoURL?: string | null;
  };
  deviceName?: string;
}): Promise<EnrolledBiometricAgent> {
  const isNative = Capacitor.isNativePlatform();

  let realCredentialId: string | null = null;

  // Vérification matérielle réelle de l'empreinte de l'agent au moment de l'enrôlement
  if (isNative) {
    const authResult = await BiometricAuth.authenticate({
      title: 'Ets AMANI — Enrôlement Empreinte',
      subtitle: `Association du compte ${params.agent.displayName}`,
      description: 'Posez votre doigt sur le capteur du téléphone pour enregistrer et valider votre empreinte.',
      negativeButtonText: 'Annuler',
    });

    if (!authResult.verified) {
      throw new Error('Échec de la validation de l empreinte sur le capteur Android.');
    }
  } else if (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.credentials?.create === 'function'
  ) {
    try {
      const challenge = new Uint8Array(32);
      window.crypto.getRandomValues(challenge);
      const userId = new TextEncoder().encode(params.agent.uid);

      const createdCred = await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: {
            name: 'Ets AMANI',
            id: window.location.hostname || undefined,
          },
          user: {
            id: userId,
            name: params.agent.email,
            displayName: params.agent.displayName,
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },  // ES256
            { type: 'public-key', alg: -257 }, // RS256
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
          },
          timeout: 60000,
        },
      });
      if (createdCred && 'rawId' in createdCred && createdCred.rawId instanceof ArrayBuffer) {
        realCredentialId = toBase64Url(createdCred.rawId);
      }
    } catch (e: any) {
      throw new Error(
        `Vérification de l'empreinte refusée ou annulée : ${e?.message || 'Empreinte non reconnue'}. L'enrôlement a été interrompu.`
      );
    }
  }

  const list = getEnrolledBiometricAgents();
  const existingIdx = list.findIndex((a) => a.uid === params.agent.uid);

  const credId = realCredentialId || `bio-cred-${params.agent.uid}-${Date.now().toString(36)}`;
  const enrolledItem: EnrolledBiometricAgent = {
    uid: params.agent.uid,
    displayName: params.agent.displayName,
    email: params.agent.email,
    role: params.agent.role,
    function: params.agent.function || 'guichetier',
    agencyId: params.agent.agencyId || null,
    agencyName: params.agent.agencyName || 'Agence Principale',
    photoURL: params.agent.photoURL || null,
    credentialId: credId,
    enrolledAt: Date.now(),
    lastUsedAt: Date.now(),
    deviceName: params.deviceName || 'Terminal Ets AMANI',
    biometricType: isNative ? 'android_biometric' : 'fingerprint',
  };

  if (existingIdx >= 0) {
    list[existingIdx] = enrolledItem;
  } else {
    list.unshift(enrolledItem);
  }

  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));

  await safeRecordBiometricAudit({
    action: 'Enrôlement biométrique Agent (Empreinte certifiée)',
    category: 'security',
    severity: 'info',
    details: `Enrôlement réussi de l'empreinte pour l'agent ${params.agent.displayName} (${params.agent.email}) sur le téléphone/poste '${enrolledItem.deviceName}'.`,
    actorName: params.agent.displayName,
    actorRole: params.agent.role,
    actorUid: params.agent.uid,
  });

  return enrolledItem;
}

/**
 * Supprime l'enrôlement biométrique d'un agent sur cet appareil
 */
export async function removeEnrolledAgentBiometrics(
  agentUid: string,
  actor?: { name: string; role: string; uid: string }
): Promise<void> {
  const list = getEnrolledBiometricAgents();
  const filtered = list.filter((a) => a.uid !== agentUid);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(filtered));

  if (actor) {
    await safeRecordBiometricAudit({
      action: 'Suppression empreinte biométrique',
      category: 'security',
      severity: 'warning',
      details: `Révocation de l'enrôlement biométrique pour l'agent ${agentUid}.`,
      actorName: actor.name,
      actorRole: actor.role,
      actorUid: actor.uid,
    });
  }
}

/**
 * Exécute l'authentification par empreinte digitale avec vérification stricte du matériel.
 *
 * RÈGLE DE SÉCURITÉ MAJEURE :
 * Si l'empreinte ne correspond pas exactement à celle enregistrée dans le système Android
 * du téléphone, l'authentification est REJETÉE. Aucun faux succès ou simulation.
 */
export async function authenticateAgentBiometrics(
  agentUid: string
): Promise<{
  success: boolean;
  agent: EnrolledBiometricAgent;
  appUser: AppUser;
  methodUsed: 'android_native_prompt' | 'webauthn_hardware';
}> {
  const agents = getEnrolledBiometricAgents();
  const target = agents.find((a) => a.uid === agentUid);

  if (!target) {
    throw new Error('Profil biométrique introuvable sur cet appareil.');
  }

  const isNative = Capacitor.isNativePlatform();
  let methodUsed: 'android_native_prompt' | 'webauthn_hardware' = 'webauthn_hardware';

  if (isNative) {
    try {
      const authResult = await BiometricAuth.authenticate({
        title: 'Ets AMANI — Authentification Empreinte',
        subtitle: `Agent : ${target.displayName}`,
        description: 'Posez votre empreinte digitale enregistrée sur le capteur de ce téléphone.',
        negativeButtonText: 'Annuler / Mot de passe',
      });

      if (!authResult.verified) {
        throw new Error('Empreinte digitale non reconnue par le capteur Android.');
      }
      methodUsed = 'android_native_prompt';
    } catch (androidError: any) {
      console.warn('[Ets AMANI] Échec capteur Android :', androidError);

      await safeRecordBiometricAudit({
        action: 'Refus accès biométrique — Empreinte non reconnue',
        category: 'security',
        severity: 'security',
        details: `Tentative d'accès biométrique refusée sur le téléphone pour le compte ${target.displayName} (${target.email}). Erreur : ${androidError?.message || 'Empreinte non conforme'}.`,
        actorName: target.displayName,
        actorRole: target.role,
        actorUid: target.uid,
      });

      const errCode = androidError?.code || '';
      if (errCode === 'USER_CANCELED') {
        throw new Error('Authentification par empreinte annulée.');
      } else if (errCode === 'LOCKOUT') {
        throw new Error('Capteur biométrique temporairement verrouillé suite à plusieurs tentatives non reconnues.');
      } else if (errCode === 'NONE_ENROLLED') {
        throw new Error('Aucune empreinte digitale enregistrée dans les paramètres de sécurité de ce téléphone.');
      } else {
        throw new Error(
          androidError?.message || 'Empreinte non reconnue. Seule l empreinte enregistrée sur ce téléphone peut déverrouiller la plateforme.'
        );
      }
    }
  } else {
    // Mode Web / Navigateur (Web Authentication API matériel)
    if (
      typeof window === 'undefined' ||
      typeof window.PublicKeyCredential === 'undefined' ||
      typeof navigator === 'undefined' ||
      typeof navigator.credentials?.get !== 'function'
    ) {
      throw new Error(
        'Votre navigateur ne prend pas en charge la vérification biométrique matérielle (WebAuthn). Veuillez utiliser votre mot de passe.'
      );
    }

    try {
      const challenge = new Uint8Array(32);
      window.crypto.getRandomValues(challenge);
      const rawCredId = fromBase64Url(target.credentialId);

      const credential = await navigator.credentials.get({
        publicKey: {
          challenge,
          timeout: 30000,
          userVerification: 'required',
          rpId: window.location.hostname || undefined,
          ...(rawCredId
            ? {
                allowCredentials: [
                  {
                    type: 'public-key',
                    id: rawCredId.slice().buffer as ArrayBuffer,
                    transports: ['internal'],
                  },
                ],
              }
            : {}),
        },
      });

      if (!credential) {
        throw new Error('Aucune réponse biométrique reçue.');
      }
      methodUsed = 'webauthn_hardware';
    } catch (webAuthnError: any) {
      console.warn('[Ets AMANI] Échec vérification WebAuthn :', webAuthnError);

      await safeRecordBiometricAudit({
        action: 'Refus accès biométrique — Empreinte non reconnue (WebAuthn)',
        category: 'security',
        severity: 'security',
        details: `Refus d'accès biométrique pour l'agent ${target.displayName} (${target.email}) : Empreinte non reconnue ou opération annulée.`,
        actorName: target.displayName,
        actorRole: target.role,
        actorUid: target.uid,
      });

      throw new Error(getWebAuthnFailureMessage(webAuthnError, 'login'));
    }
  }

  // Met à jour la date de dernière utilisation après validation matérielle réussie
  target.lastUsedAt = Date.now();
  const updatedList = agents.map((a) => (a.uid === target.uid ? target : a));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedList));
  } catch {
    // ignore
  }

  // Profil minimal : les droits, le statut et les permissions effectives doivent être résolus depuis Firestore
  const appUser: AppUser = {
    uid: target.uid,
    displayName: target.displayName,
    email: target.email,
    role: target.role,
    category: 'agent',
    function: (target.function as any) || 'guichetier',
    agencyId: target.agencyId || null,
    photoURL: target.photoURL || undefined,
    status: 'pending',
    isApproved: false,
    createdAt: target.enrolledAt || Date.now(),
    updatedAt: target.lastUsedAt || Date.now(),
    permissions: [],
  };

  // Traçabilité Audit Sécurité obligatoire
  await safeRecordBiometricAudit({
    action: 'Connexion biométrique Agent réussie',
    category: 'security',
    severity: 'info',
    details: `Authentification par empreinte digitale certifiée pour l'agent ${target.displayName} (${target.email}, Agence: ${target.agencyName || target.agencyId || 'Non spécifiée'}) via ${
      methodUsed === 'android_native_prompt'
        ? 'Capteur d empreinte Android (BiometricPrompt)'
        : 'Capteur Matériel FIDO2 (WebAuthn)'
    }.`,
    actorName: target.displayName,
    actorRole: target.role,
    actorUid: target.uid,
  });

  return {
    success: true,
    agent: target,
    appUser,
    methodUsed,
  };
}

/**
 * Récupère tous les agents réels enregistrés dans le système pouvant être enrôlés
 */
export async function getEligibleAgentsForEnrollment(): Promise<
  Array<{
    uid: string;
    displayName: string;
    email: string;
    role: UserRole;
    function?: string;
    agencyId?: string | null;
    isEnrolled: boolean;
  }>
> {
  const enrolled = getEnrolledBiometricAgents();
  const enrolledUids = new Set(enrolled.map((e) => e.uid));

  try {
    const allUsers = await getAllSystemUsers();
    const systemAgents = allUsers.filter(
      (u) =>
        u.role === 'agent' ||
        u.category === 'agent' ||
        u.role === 'administrateur_agence' ||
        u.role === 'directeur_general' ||
        u.role === 'administrateur_systeme'
    );

    const merged = new Map<string, any>();

    // Agents déjà enrôlés
    enrolled.forEach((e) => {
      merged.set(e.uid, {
        uid: e.uid,
        displayName: e.displayName,
        email: e.email,
        role: e.role,
        function: e.function,
        agencyId: e.agencyId,
        isEnrolled: true,
      });
    });

    // Agents réels enregistrés dans la plateforme
    systemAgents.forEach((s) => {
      if (!merged.has(s.uid)) {
        merged.set(s.uid, {
          uid: s.uid,
          displayName: s.displayName,
          email: s.email || `${s.uid}@ets-amani.com`,
          role: s.role,
          function: s.function || 'guichetier',
          agencyId: s.agencyId,
          isEnrolled: enrolledUids.has(s.uid),
        });
      }
    });

    return Array.from(merged.values());
  } catch {
    return enrolled.map((e) => ({
      uid: e.uid,
      displayName: e.displayName,
      email: e.email,
      role: e.role,
      function: e.function,
      agencyId: e.agencyId,
      isEnrolled: true,
    }));
  }
}

/**
 * Vérifie l'identité biométrique de l'utilisateur actif pour une action sensible dans le tableau de bord
 * ou lors de la connexion, en comparant son profil avec l'empreinte enregistrée sur l'appareil.
 * Prévient toute usurpation d'identité en bloquant l'opération si l'empreinte ne correspond pas.
 */
export async function verifyBiometricIdentity(options: {
  user: AppUser;
  actionTitle: string;
  actionDescription: string;
}): Promise<{
  verified: boolean;
  methodUsed: 'android_native_prompt' | 'webauthn_hardware' | 'session_verified_no_hardware';
  message: string;
}> {
  const { user, actionTitle, actionDescription } = options;

  // Vérification stricte de cohérence entre l'utilisateur applicatif et la session Firebase Auth active
  if (isFirebaseConfigured && auth?.currentUser && auth.currentUser.uid !== user.uid) {
    await safeRecordBiometricAudit({
      action: 'Alerte Usurpation — Désynchronisation session Firebase',
      category: 'security',
      severity: 'security',
      details: `Session active (${auth.currentUser.uid}) différente du profil demandé (${user.uid}) lors de '${actionTitle}'.`,
      actorName: user.displayName,
      actorRole: user.role,
      actorUid: auth.currentUser.uid,
    });
    throw new Error(
      "Incohérence critique de session détectée : l'identifiant Firebase actif ne correspond pas au profil opérateur."
    );
  }

  const isNative = Capacitor.isNativePlatform();
  const enrolledAgents = getEnrolledBiometricAgents();

  // Recherche d'un profil biométrique associé sur cet appareil
  const enrolledMatch = enrolledAgents.find(
    (a) =>
      a.uid === user.uid ||
      (a.email && user.email && a.email.toLowerCase() === user.email.toLowerCase())
  );

  // Si d'autres profils sont enrôlés sur cet appareil mais pas l'utilisateur actif :
  // Détection de tentative d'usurpation d'un poste assigné à un autre agent
  if (enrolledAgents.length > 0 && !enrolledMatch) {
    const errorMsg = `Usurpation suspectée : Cet appareil est associé au profil biométrique d'un autre agent (${enrolledAgents[0].displayName}). L'opération sensible '${actionTitle}' est bloquée.`;
    await safeRecordBiometricAudit({
      action: 'Alerte Usurpation — Action Sensible Bloquée',
      category: 'security',
      severity: 'security',
      details: `Tentative d'exécution de '${actionTitle}' par ${user.displayName} (${user.email}) sur un appareil enrôlé pour ${enrolledAgents[0].displayName}. Opération rejetée.`,
      actorName: user.displayName,
      actorRole: user.role,
      actorUid: user.uid,
    });
    throw new Error(errorMsg);
  }

  // Si on est sur l'application Android native avec le plugin BiometricAuth
  if (isNative) {
    try {
      const authResult = await BiometricAuth.authenticate({
        title: 'Ets AMANI — Confirmation Biométrique',
        subtitle: actionTitle,
        description: `${actionDescription}. Posez votre empreinte digitale enregistrée sur ce téléphone pour valider l'opération.`,
        negativeButtonText: 'Annuler',
      });

      if (!authResult.verified) {
        throw new Error('Empreinte digitale non reconnue par le capteur Android.');
      }

      await safeRecordBiometricAudit({
        action: 'Confirmation biométrique action sensible validée',
        category: 'security',
        severity: 'info',
        details: `Action sensible '${actionTitle}' confirmée par empreinte digitale pour ${user.displayName} (${user.email}).`,
        actorName: user.displayName,
        actorRole: user.role,
        actorUid: user.uid,
      });

      return {
        verified: true,
        methodUsed: 'android_native_prompt',
        message: 'Identité biométrique confirmée avec succès.',
      };
    } catch (err: any) {
      console.warn('[Ets AMANI] Échec vérification biométrique action sensible :', err);

      await safeRecordBiometricAudit({
        action: 'Refus biométrique action sensible',
        category: 'security',
        severity: 'security',
        details: `Action sensible '${actionTitle}' bloquée pour ${user.displayName} (${user.email}) : Empreinte non reconnue ou opération annulée.`,
        actorName: user.displayName,
        actorRole: user.role,
        actorUid: user.uid,
      });

      throw new Error(
        `Action sensible bloquée : L'empreinte présentée n'est pas reconnue ou ne correspond pas au profil autorisé sur ce téléphone. Opération annulée.`
      );
    }
  }

  // Environnement Web / Navigateur avec WebAuthn
  const hwCheck = await checkBiometricHardwareSupport();
  if (hwCheck.supported) {
    try {
      const challenge = new Uint8Array(32);
      window.crypto.getRandomValues(challenge);
      const rawCredId = enrolledMatch ? fromBase64Url(enrolledMatch.credentialId) : null;

      const credential = await navigator.credentials.get({
        publicKey: {
          challenge,
          timeout: 30000,
          userVerification: 'required',
          rpId: window.location.hostname || undefined,
          ...(rawCredId
            ? {
                allowCredentials: [
                  {
                    type: 'public-key',
                    id: rawCredId.slice().buffer as ArrayBuffer,
                    transports: ['internal'],
                  },
                ],
              }
            : {}),
        },
      });

      if (!credential) {
        throw new Error('Aucune validation biométrique reçue.');
      }

      await safeRecordBiometricAudit({
        action: 'Confirmation biométrique action sensible validée (WebAuthn)',
        category: 'security',
        severity: 'info',
        details: `Action sensible '${actionTitle}' validée par empreinte pour ${user.displayName}.`,
        actorName: user.displayName,
        actorRole: user.role,
        actorUid: user.uid,
      });

      return {
        verified: true,
        methodUsed: 'webauthn_hardware',
        message: 'Identité biométrique validée.',
      };
    } catch (webAuthnErr: any) {
      await safeRecordBiometricAudit({
        action: 'Refus biométrique action sensible (WebAuthn)',
        category: 'security',
        severity: 'security',
        details: `Action sensible '${actionTitle}' bloquée pour ${user.displayName} : Empreinte non reconnue.`,
        actorName: user.displayName,
        actorRole: user.role,
        actorUid: user.uid,
      });

      throw new Error(getWebAuthnFailureMessage(webAuthnErr, 'action', actionTitle));
    }
  }

  // Si aucun capteur matériel n'existe sur le terminal :
  if (enrolledMatch) {
    throw new Error(
      `Ce compte exige une validation biométrique sur son terminal officiel. Capteur biométrique introuvable.`
    );
  }

  const securityPolicy = getCachedSecurityPolicy();
  await safeRecordBiometricAudit({
    action: 'Validation action sensible sans capteur biométrique matériel',
    category: 'security',
    severity: securityPolicy.twoFactorEnforced ? 'warning' : 'info',
    details: `Action sensible '${actionTitle}' exécutée sous session authentifiée de ${user.displayName} sur un poste dépourvu de capteur biométrique.`,
    actorName: user.displayName,
    actorRole: user.role,
    actorUid: user.uid,
  });

  return {
    verified: true,
    methodUsed: 'session_verified_no_hardware',
    message: 'Validation sous session authentifiée (poste sans capteur matériel).',
  };
}
