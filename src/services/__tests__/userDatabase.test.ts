import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as firestoreModule from 'firebase/firestore';
import { db } from '../../lib/db';
import * as firebaseLib from '../../lib/firebase';
import {
  buildFirestoreErrorInfo,
  handleFirestoreError,
  OperationType,
  testConnection,
} from '../../lib/firestoreErrorHandler';
import {
  buildUsersCsvContent,
  buildUsersJsonContent,
  computeUserDatabaseStats,
  getAllLocalUsers,
  getLocalUserById,
  LEGACY_LOCAL_USERS_KEY,
  migrateLegacyLocalUsersToDexie,
  PROTECTED_SYSTEM_ADMIN_EMAIL,
  PROTECTED_SYSTEM_ADMIN_UID,
  queryUsersDatabase,
  resetUserDatabaseMigrationFlagForTests,
  saveUserRecordChanges,
  toLocalUserRecord,
  upsertLocalUserRecord,
} from '../UserDatabaseService';
import { DG_USER, SYS_ADMIN_USER } from './testHelpers';

async function resetUserDbTables(): Promise<void> {
  await Promise.all([
    db.users.clear(),
    db.syncQueue.clear(),
  ]);
  localStorage.clear();
  resetUserDatabaseMigrationFlagForTests();
}

describe('Base de données utilisateurs (Dexie + Cloud Firestore)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await resetUserDbTables();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('indexe et persiste les profils utilisateurs dans la table Dexie users (v9)', async () => {
    await upsertLocalUserRecord(
      {
        uid: 'agent-101',
        displayName: 'Grace Mbombo',
        email: 'Grace.Mbombo@ets-amani.cd',
        phone: '+243970111222',
        role: 'agent',
        function: 'guichetier',
        agencyId: 'ag-goma-1',
        status: 'active',
        isApproved: true,
        commune: 'Karisimbi',
        profession: 'Caissière',
      },
      'synced'
    );

    const fetched = await getLocalUserById('agent-101');
    expect(fetched).toBeDefined();
    expect(fetched?.email).toBe('grace.mbombo@ets-amani.cd');
    expect(fetched?.category).toBe('agent');
    expect(fetched?.syncStatus).toBe('synced');

    const byRole = await db.users.where('role').equals('agent').toArray();
    expect(byRole).toHaveLength(1);
    expect(byRole[0].uid).toBe('agent-101');
  });

  it('migre de façon non destructive les profils localStorage hérités vers Dexie users', async () => {
    await upsertLocalUserRecord(
      {
        uid: 'existing-uid',
        displayName: 'Profil Dexie Prioritaire',
        email: 'dexie@ets-amani.cd',
        role: 'agent',
        status: 'active',
      },
      'synced'
    );

    localStorage.setItem(
      LEGACY_LOCAL_USERS_KEY,
      JSON.stringify([
        {
          uid: 'existing-uid',
          displayName: 'Ancien Nom Écrasé',
          email: 'old@ets-amani.cd',
          role: 'client',
          status: 'pending',
        },
        {
          uid: 'user-legacy-42',
          displayName: 'Moïse Legacy',
          email: 'moise.legacy@ets-amani.cd',
          role: 'abonne',
          agencyId: 'ag-bukavu-1',
          status: 'active',
        },
      ])
    );

    localStorage.setItem(
      'ets_amani_session_user',
      JSON.stringify({
        uid: 'session-client-9',
        displayName: 'Chantal Session',
        email: 'chantal@ets-amani.cd',
        role: 'client',
        status: 'approved',
      })
    );

    resetUserDatabaseMigrationFlagForTests();
    const migrated = await migrateLegacyLocalUsersToDexie();
    expect(migrated).toBe(2);

    const existing = await db.users.get('existing-uid');
    expect(existing?.displayName).toBe('Profil Dexie Prioritaire');

    const legacy = await db.users.get('user-legacy-42');
    expect(legacy?.displayName).toBe('Moïse Legacy');
    expect(legacy?.syncStatus).toBe('local');

    const sessionUser = await db.users.get('session-client-9');
    expect(sessionUser?.isApproved).toBe(true);
  });

  it('filtre la base utilisateurs par recherche, rôle, agence, statut et UID hérités', async () => {
    await upsertLocalUserRecord({
      uid: PROTECTED_SYSTEM_ADMIN_UID,
      displayName: 'Aimable SysAdmin',
      email: PROTECTED_SYSTEM_ADMIN_EMAIL,
      role: 'administrateur_systeme',
      agencyId: null,
      status: 'active',
    });
    await upsertLocalUserRecord({
      uid: 'agent-goma-1',
      displayName: 'Jean-Luc Kabila',
      email: 'jl@ets-amani.cd',
      role: 'agent',
      agencyId: 'ag-goma-1',
      status: 'approved',
      commune: 'Goma',
    });
    await upsertLocalUserRecord({
      uid: 'user-legacy-99',
      displayName: 'Ancien Client Bukavu',
      email: 'ancien@ets-amani.cd',
      role: 'client',
      agencyId: 'ag-bukavu-1',
      status: 'pending',
    });
    await upsertLocalUserRecord({
      uid: 'client-disabled-1',
      displayName: 'Compte Bloqué',
      email: 'bloque@ets-amani.cd',
      role: 'client',
      agencyId: 'ag-goma-1',
      status: 'disabled',
    });

    const bySearch = await queryUsersDatabase({ search: 'goma' });
    expect(bySearch.users.map((u) => u.uid).sort()).toEqual([
      'agent-goma-1',
      'client-disabled-1',
    ]);

    const byName = await queryUsersDatabase({ search: 'kabila' });
    expect(byName.users.map((u) => u.uid)).toEqual(['agent-goma-1']);

    const activeClientsAndAgents = await queryUsersDatabase({ status: 'active' });
    expect(activeClientsAndAgents.users.map((u) => u.uid).sort()).toEqual([
      PROTECTED_SYSTEM_ADMIN_UID,
      'agent-goma-1',
    ]);

    const unassigned = await queryUsersDatabase({ agencyId: 'unassigned' });
    expect(unassigned.users.map((u) => u.uid)).toEqual([PROTECTED_SYSTEM_ADMIN_UID]);

    const onlyLegacy = await queryUsersDatabase({ onlyLegacyUid: true });
    expect(onlyLegacy.users.map((u) => u.uid)).toEqual(['user-legacy-99']);

    const all = await getAllLocalUsers();
    const stats = computeUserDatabaseStats(all);
    expect(stats.total).toBe(4);
    expect(stats.active).toBe(2);
    expect(stats.pending).toBe(1);
    expect(stats.disabled).toBe(1);
    expect(stats.legacyUnlinkedCount).toBe(1);
    expect(stats.byRole.client).toBe(2);
  });

  it('protège le compte officiel Administrateur Système contre la rétrogradation ou désactivation', async () => {
    await upsertLocalUserRecord({
      uid: PROTECTED_SYSTEM_ADMIN_UID,
      displayName: 'Admin Système Officiel',
      email: PROTECTED_SYSTEM_ADMIN_EMAIL,
      role: 'administrateur_systeme',
      agencyId: null,
      status: 'active',
    });

    await expect(
      saveUserRecordChanges(
        PROTECTED_SYSTEM_ADMIN_UID,
        { role: 'client' },
        { uid: DG_USER.uid, name: DG_USER.displayName, role: DG_USER.role }
      )
    ).rejects.toThrow(/Rétrogradation interdite/i);

    await expect(
      saveUserRecordChanges(
        PROTECTED_SYSTEM_ADMIN_UID,
        { status: 'disabled' },
        { uid: DG_USER.uid, name: DG_USER.displayName, role: DG_USER.role }
      )
    ).rejects.toThrow(/protégé/i);
  });

  it('met à jour localement et met en file syncQueue en cas d’indisponibilité réseau Firestore', async () => {
    await upsertLocalUserRecord({
      uid: 'agent-offline-1',
      displayName: 'Aline Caissière',
      email: 'aline@ets-amani.cd',
      role: 'agent',
      agencyId: 'ag-goma-1',
      status: 'active',
    });

    vi.spyOn(firebaseLib, 'isFirebaseConfigured', 'get' as never);
    // Remplace temporairement isFirebaseConfigured pour simuler un échec réseau Firestore
    Object.defineProperty(firebaseLib, 'isFirebaseConfigured', {
      value: true,
      configurable: true,
    });
    vi.mocked(firestoreModule.updateDoc).mockRejectedValueOnce(
      new Error('network-unavailable')
    );

    const updated = await saveUserRecordChanges(
      'agent-offline-1',
      { displayName: 'Aline Caissière Principale', phone: '+243990001122' },
      { uid: SYS_ADMIN_USER.uid, name: SYS_ADMIN_USER.displayName, role: SYS_ADMIN_USER.role }
    );

    Object.defineProperty(firebaseLib, 'isFirebaseConfigured', {
      value: false,
      configurable: true,
    });

    expect(updated.displayName).toBe('Aline Caissière Principale');
    expect(updated.syncStatus).toBe('pending');

    const queued = await db.syncQueue.where('entity').equals('user').toArray();
    expect(queued).toHaveLength(1);
    expect(queued[0].entityId).toBe('agent-offline-1');
    expect(queued[0].operation).toBe('update');
  });

  it('génère des exports CSV et JSON propres sans exposer de secrets', () => {
    const users = [
      toLocalUserRecord('u-1', {
        displayName: 'Benoit; "Client"',
        email: 'benoit@ets-amani.cd',
        phone: '+243970000111',
        role: 'client',
        agencyId: 'ag-1',
        status: 'active',
        commune: 'Goma',
        profession: 'Commerçant',
      }),
    ];

    const csv = buildUsersCsvContent(users, [
      {
        id: 'ag-1',
        name: 'Agence Goma Centre',
        code: 'GOM',
        city: 'Goma',
        country: 'RDC',
        status: 'active',
      },
    ]);

    expect(csv).toContain('UID;NomComplet;Email');
    expect(csv).toContain('"Benoit; ""Client"""');
    expect(csv).toContain('Agence Goma Centre');

    const jsonStr = buildUsersJsonContent(users);
    const parsed = JSON.parse(jsonStr) as Array<Record<string, unknown>>;
    expect(parsed).toHaveLength(1);
    expect(parsed[0].uid).toBe('u-1');
    expect(parsed[0]).not.toHaveProperty('password');
  });

  it('produit des erreurs Firestore structurées et exécute testConnection sans bloquer', async () => {
    const info = buildFirestoreErrorInfo(
      new Error('Missing or insufficient permissions'),
      OperationType.UPDATE,
      'users/u-1'
    );
    expect(info.operationType).toBe('update');
    expect(info.path).toBe('users/u-1');
    expect(info).toHaveProperty('authInfo');

    expect(() =>
      handleFirestoreError(
        new Error('permission-denied'),
        OperationType.LIST,
        'users'
      )
    ).toThrow(/"operationType":"list".*"path":"users"/);

    const unconfiguredRes = await testConnection();
    expect(unconfiguredRes.ok).toBe(false);
    expect(unconfiguredRes.offline).toBe(true);

    Object.defineProperty(firebaseLib, 'isFirebaseConfigured', {
      value: true,
      configurable: true,
    });
    vi.mocked(firestoreModule.getDocFromServer).mockRejectedValueOnce(
      new Error('the client is offline')
    );
    const offlineRes = await testConnection();
    Object.defineProperty(firebaseLib, 'isFirebaseConfigured', {
      value: false,
      configurable: true,
    });
    expect(offlineRes.ok).toBe(false);
    expect(offlineRes.offline).toBe(true);
  });
});
