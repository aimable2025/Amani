import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as firestoreModule from 'firebase/firestore';
import {
  OFFICIAL_FIREBASE_CONFIG,
  REQUIRED_FIREBASE_PROJECT_ID,
  REQUIRED_PROJECT_NUMBER,
  REQUIRED_STORAGE_BUCKET,
  validateFirebaseConfig,
} from '../../lib/firebaseConfigValidation';
import {
  classifyAndMapAuthError,
  normalizeLoginEmail,
  validateLoginInput,
} from '../../utils/authErrorMessages';
import {
  mapFirestoreToAppUser,
  resolveAndRepairUserProfile,
} from '../UserProfileService';
import {
  isLegacyUnlinkedUid,
  reconcileLegacyUserUid,
} from '../SystemUserService';

describe('Configuration Firebase unifiée (Ets AMANI)', () => {
  it('valide la configuration officielle ets-amani sans erreur', () => {
    const result = validateFirebaseConfig(OFFICIAL_FIREBASE_CONFIG);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('rejette tout projet Firebase différent de ets-amani', () => {
    const result = validateFirebaseConfig({
      ...OFFICIAL_FIREBASE_CONFIG,
      projectId: 'autre-projet',
      messagingSenderId: '1234567890',
      storageBucket: 'autre-projet.firebasestorage.app',
      apiKey: '',
    });
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThanOrEqual(4);
  });

  it('correspond au google-services.json Android et aux index Firestore', () => {
    const rootDir = path.resolve(__dirname, '../../..');
    const googleServicesRaw = fs.readFileSync(
      path.join(rootDir, 'android/app/google-services.json'),
      'utf8'
    );
    const googleServices = JSON.parse(googleServicesRaw) as {
      project_info: {
        project_id: string;
        project_number: string;
        storage_bucket: string;
      };
      client: Array<{
        client_info: { android_client_info: { package_name: string } };
      }>;
    };

    expect(googleServices.project_info.project_id).toBe(REQUIRED_FIREBASE_PROJECT_ID);
    expect(googleServices.project_info.project_number).toBe(REQUIRED_PROJECT_NUMBER);
    expect(googleServices.project_info.storage_bucket).toBe(REQUIRED_STORAGE_BUCKET);
    expect(
      googleServices.client.some(
        (c) => c.client_info.android_client_info.package_name === 'com.aimable.etsamani'
      )
    ).toBe(true);

    const indexesRaw = fs.readFileSync(
      path.join(rootDir, 'firestore.indexes.json'),
      'utf8'
    );
    const indexesJson = JSON.parse(indexesRaw) as {
      indexes: Array<{ collectionGroup: string }>;
    };
    const groups = indexesJson.indexes.map((i) => i.collectionGroup);
    expect(groups).toContain('clientOrders');
    expect(groups).toContain('users');
    expect(groups).toContain('smsOperations');
  });
});

describe('Normalisation des identifiants et classification des erreurs Auth/Firestore', () => {
  it('normalise uniquement email et ne tronque jamais le mot de passe', () => {
    expect(normalizeLoginEmail('  Agent.Goma@ETS-AMANI.CD  ')).toBe(
      'agent.goma@ets-amani.cd'
    );

    const valid = validateLoginInput('  USER@ets-amani.com ', ' secret WithSpace ');
    expect(valid.valid).toBe(true);
    expect(valid.normalizedEmail).toBe('user@ets-amani.com');

    const invalidEmail = validateLoginInput('invalide', 'password123');
    expect(invalidEmail.valid).toBe(false);

    const missingPass = validateLoginInput('user@ets-amani.com', '');
    expect(missingPass.valid).toBe(false);
  });

  it('distingue strictement erreur Auth, erreur Firestore permission-denied et offline', () => {
    const credErr = classifyAndMapAuthError(
      { code: 'auth/invalid-credential' },
      { isOnline: true, phase: 'auth' }
    );
    expect(credErr.isCredentialError).toBe(true);
    expect(credErr.isProfileOrRuleError).toBe(false);
    expect(credErr.message).toContain('Email ou mot de passe incorrect');

    const permErr = classifyAndMapAuthError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      { isOnline: true, phase: 'profile' }
    );
    expect(permErr.state).toBe('access_denied');
    expect(permErr.isProfileOrRuleError).toBe(true);
    expect(permErr.isCredentialError).toBe(false);
    expect(permErr.message).toContain('règles de sécurité');

    const netErr = classifyAndMapAuthError(
      { code: 'unavailable', message: 'Failed to get document because the client is offline.' },
      { isOnline: false, phase: 'profile' }
    );
    expect(netErr.state).toBe('network_error');
    expect(netErr.isNetworkError).toBe(true);
    expect(netErr.isCredentialError).toBe(false);

    const tooMany = classifyAndMapAuthError({ code: 'auth/too-many-requests' });
    expect(tooMany.message).toContain('Trop de tentatives');

    const disabled = classifyAndMapAuthError({ code: 'auth/user-disabled' });
    expect(disabled.state).toBe('disabled');
  });
});

describe('Résolution et préservation complète des profils multi-appareils', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('préserve functions, serviceAssignments, multiServiceEnabled, mobilityScope lors du mapping Firestore', () => {
    const mapped = mapFirestoreToAppUser('uid-agent-1', {
      displayName: 'Agent Polyvalent',
      email: 'Agent@Ets-Amani.cd ',
      role: 'agent',
      category: 'agent',
      function: 'guichetier',
      functions: ['guichetier', 'agent_change'],
      multiServiceEnabled: true,
      serviceAssignments: [
        {
          id: 'assign-1',
          service: 'agent_change',
          type: 'permanent',
          status: 'approved',
          active: true,
          createdAt: 1000,
          updatedAt: 2000,
        },
      ],
      authorizedAgencyIds: ['agence-goma-centre', 'agence-katindo'],
      mobilityScope: 'multi_agency',
      agencyId: 'agence-goma-centre',
      status: 'active',
      isApproved: true,
      permissions: ['operations_create', 'operations_read'],
      createdAt: 1700000000000,
      updatedAt: 1700000005000,
    });

    expect(mapped.uid).toBe('uid-agent-1');
    expect(mapped.email).toBe('agent@ets-amani.cd');
    expect(mapped.multiServiceEnabled).toBe(true);
    expect(mapped.functions).toEqual(['guichetier', 'agent_change']);
    expect(mapped.serviceAssignments).toHaveLength(1);
    expect(mapped.authorizedAgencyIds).toEqual(['agence-goma-centre', 'agence-katindo']);
    expect(mapped.mobilityScope).toBe('multi_agency');
  });

  it('résout un profil existant depuis le serveur Firestore sur un nouvel appareil', async () => {
    vi.mocked(firestoreModule.getDocFromServer).mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        uid: 'uid-existing-user',
        displayName: 'Jean Mukendi',
        email: 'jean@ets-amani.cd',
        role: 'administrateur_agence',
        category: 'direction',
        agencyId: 'agence-goma-centre',
        status: 'active',
        isApproved: true,
        permissions: ['users.read', 'users.manage'],
      }),
    } as never);

    const res = await resolveAndRepairUserProfile({
      uid: 'uid-existing-user',
      email: 'jean@ets-amani.cd',
    });

    expect(res.status).toBe('found');
    expect(res.profile?.role).toBe('administrateur_agence');
    expect(res.profile?.agencyId).toBe('agence-goma-centre');
  });

  it('ne crée jamais automatiquement un rôle privilégié quand users/{uid} est absent', async () => {
    vi.mocked(firestoreModule.getDocFromServer).mockResolvedValueOnce({
      exists: () => false,
      data: () => undefined,
    } as never);
    vi.mocked(firestoreModule.getDocs).mockResolvedValueOnce({ docs: [] } as never);

    const res = await resolveAndRepairUserProfile({
      uid: 'uid-unlinked-admin',
      email: 'admin-sans-profil@ets-amani.cd',
    });

    expect(res.status).toBe('not_found');
    expect(res.profile).toBeNull();
    expect(res.message).toContain('users/uid-unlinked-admin');
    expect(firestoreModule.setDoc).not.toHaveBeenCalled();
  });

  it('répare de façon sûre uniquement une demande publique pending client/abonne', async () => {
    vi.mocked(firestoreModule.getDocFromServer)
      .mockResolvedValueOnce({
        exists: () => false,
        data: () => undefined,
      } as never)
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          uid: 'uid-client-legacy',
          displayName: 'Aline Client',
          email: 'aline@example.com',
          role: 'client',
          category: 'client',
          status: 'pending',
          isApproved: false,
          permissions: [],
        }),
      } as never);

    vi.mocked(firestoreModule.getDocs).mockResolvedValueOnce({
      docs: [
        {
          data: () => ({
            uid: 'uid-client-legacy',
            fullName: 'Aline Client',
            requestedRole: 'client',
            status: 'pending',
            phone: '+243990000001',
          }),
        },
      ],
    } as never);

    const res = await resolveAndRepairUserProfile({
      uid: 'uid-client-legacy',
      email: 'aline@example.com',
    });

    expect(res.status).toBe('repaired_from_legacy');
    expect(res.profile?.role).toBe('client');
    expect(res.profile?.status).toBe('pending');
    expect(res.profile?.isApproved).toBe(false);
    expect(firestoreModule.setDoc).toHaveBeenCalledTimes(1);
  });

  it('propage permission-denied sans le transformer en profil introuvable', async () => {
    vi.mocked(firestoreModule.getDocFromServer).mockRejectedValueOnce(
      Object.assign(new Error('Missing or insufficient permissions.'), {
        code: 'permission-denied',
      })
    );

    const res = await resolveAndRepairUserProfile({
      uid: 'uid-blocked',
      email: 'blocked@ets-amani.cd',
    });

    expect(res.status).toBe('permission_denied');
    expect(res.profile).toBeNull();
    expect(res.message).toContain('règles de sécurité');
  });

  it('détecte les UID synthétiques hérités et migre non destructivement vers le vrai UID Firebase', async () => {
    expect(isLegacyUnlinkedUid('user-170000-abc')).toBe(true);
    expect(isLegacyUnlinkedUid('dg-170000-xyz')).toBe(true);
    expect(isLegacyUnlinkedUid('ENoolWWLMnSl0dCqYoEPKQFgcjM2')).toBe(false);

    vi.mocked(firestoreModule.getDoc)
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          uid: 'user-170000-abc',
          displayName: 'Agent Ancien',
          email: 'Ancien.Agent@ets-amani.cd',
          role: 'agent',
          category: 'agent',
          function: 'guichetier',
          agencyId: 'agence-goma-centre',
          status: 'active',
          isApproved: true,
          permissions: ['operations_create'],
        }),
      } as never)
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({
          uid: 'RealFirebaseUid999',
          displayName: 'Agent Ancien',
          email: 'ancien.agent@ets-amani.cd',
          role: 'agent',
          category: 'agent',
          function: 'guichetier',
          agencyId: 'agence-goma-centre',
          status: 'active',
          isApproved: true,
          permissions: ['operations_create'],
        }),
      } as never);

    const migrated = await reconcileLegacyUserUid(
      'user-170000-abc',
      'RealFirebaseUid999',
      { uid: 'ENoolWWLMnSl0dCqYoEPKQFgcjM2', name: 'SysAdmin', role: 'administrateur_systeme' }
    );

    expect(migrated.uid).toBe('RealFirebaseUid999');
    expect(migrated.email).toBe('ancien.agent@ets-amani.cd');
    expect(migrated.role).toBe('agent');
    expect(migrated.agencyId).toBe('agence-goma-centre');
    expect(firestoreModule.setDoc).toHaveBeenCalled();
    expect(firestoreModule.updateDoc).toHaveBeenCalled();
  });
});

describe('Sécurité RBAC de firestore.rules', () => {
  const rulesPath = path.resolve(__dirname, '../../../firestore.rules');
  const rulesContent = fs.readFileSync(rulesPath, 'utf8');

  it('n autorise jamais une règle permissive globale request.auth != null', () => {
    expect(rulesContent).not.toMatch(/allow\s+read,\s*write:\s*if\s+request\.auth\s*!=\s*null;/);
  });

  it('supporte le statut legacy approved dans isActiveUser()', () => {
    expect(rulesContent).toContain("currentUserData().status in ['active', 'approved']");
  });

  it('autorise la création Firestore des administrateur_agence et agent par SysAdmin/DG/AdminAgence', () => {
    expect(rulesContent).toContain("'administrateur_agence'");
    expect(rulesContent).toContain("'agent'");
    expect(rulesContent).toContain("request.resource.data.get('role', null) == 'agent'");
  });

  it('protège les lectures système pour SysAdmin et utilisateurs actifs', () => {
    expect(rulesContent).toContain('allow read: if isSystemAdmin() || isActiveUser();');
  });
});
