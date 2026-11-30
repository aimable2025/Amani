import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as firestoreModule from 'firebase/firestore';
import { db } from '../../lib/db';
import * as firebaseLib from '../../lib/firebase';
import {
  buildAgenciesCsvContent,
  buildAgenciesJsonContent,
  computeAgencyDatabaseStats,
  createAgencyRecord,
  deleteAgencyRecord,
  getAllLocalAgencies,
  getLocalAgencyById,
  LEGACY_AGENCIES_CACHE_KEY,
  migrateLegacyAgenciesCacheToDexie,
  queryAgenciesDatabase,
  resetAgencyDatabaseMigrationFlagForTests,
  sanitizeAgencyWritePayload,
  syncAgenciesFromFirestore,
  updateAgencyRecord,
  upsertLocalAgencyRecord,
} from '../AgencyDatabaseService';
import {
  createAgency,
  deleteAgency,
  getAgencies,
  getAgency,
  updateAgency,
} from '../AgencyService';
import { DG_USER } from './testHelpers';

async function resetAgencyDbTables(): Promise<void> {
  await Promise.all([db.agencies.clear(), db.syncQueue.clear()]);
  localStorage.clear();
  resetAgencyDatabaseMigrationFlagForTests();
}

function withFirebaseConfigured(fn: () => Promise<void>): Promise<void> {
  Object.defineProperty(firebaseLib, 'isFirebaseConfigured', {
    value: true,
    configurable: true,
  });
  return fn().finally(() => {
    Object.defineProperty(firebaseLib, 'isFirebaseConfigured', {
      value: false,
      configurable: true,
    });
  });
}

describe('Base de données des agences (Dexie + Cloud Firestore)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await resetAgencyDbTables();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(firebaseLib, 'isFirebaseConfigured', {
      value: false,
      configurable: true,
    });
  });

  it('indexe et persiste les agences avec pays, email et observations dans Dexie agencies (v10)', async () => {
    await upsertLocalAgencyRecord(
      {
        id: 'agency-lub-01',
        name: 'Agence Lubumbashi Centre',
        code: 'lub-01',
        city: 'Lubumbashi',
        country: 'RD Congo',
        address: 'Av. Lumumba 45',
        phone: '+243990001122',
        email: 'Lubumbashi@EtsAmani.cd',
        observations: 'Guichet principal Haut-Katanga',
        managerId: 'mgr-01',
        managerName: 'Jean Kasongo',
        status: 'active',
      },
      'synced'
    );

    const fetched = await getLocalAgencyById('agency-lub-01');
    expect(fetched).toBeDefined();
    expect(fetched?.code).toBe('LUB-01');
    expect(fetched?.email).toBe('lubumbashi@etsamani.cd');
    expect(fetched?.country).toBe('RD Congo');
    expect(fetched?.observations).toBe('Guichet principal Haut-Katanga');
    expect(fetched?.syncStatus).toBe('synced');

    const byCity = await db.agencies.where('city').equals('Lubumbashi').toArray();
    expect(byCity).toHaveLength(1);
    const byStatus = await db.agencies.where('status').equals('active').toArray();
    expect(byStatus).toHaveLength(1);
    const byManager = await db.agencies.where('managerId').equals('mgr-01').toArray();
    expect(byManager).toHaveLength(1);
  });

  it('migre de façon non destructive le cache localStorage ets_amani_agencies_cache vers Dexie agencies', async () => {
    await upsertLocalAgencyRecord(
      {
        id: 'agency-dexie-first',
        name: 'Agence Dexie Prioritaire',
        code: 'DXP-01',
        city: 'Goma',
        status: 'active',
      },
      'synced'
    );

    localStorage.setItem(
      LEGACY_AGENCIES_CACHE_KEY,
      JSON.stringify([
        {
          id: 'agency-dexie-first',
          name: 'Ancien Nom Cache Écrasé',
          code: 'OLD-01',
          city: 'Bukavu',
          status: 'inactive',
        },
        {
          id: 'agency-legacy-99',
          name: 'Agence Kolwezi Sud',
          code: 'kwz-09',
          city: 'Kolwezi',
          country: 'RD Congo',
          status: 'suspended',
        },
      ])
    );

    resetAgencyDatabaseMigrationFlagForTests();
    const migrated = await migrateLegacyAgenciesCacheToDexie();
    expect(migrated).toBe(1);

    const dexieFirst = await getLocalAgencyById('agency-dexie-first');
    expect(dexieFirst?.name).toBe('Agence Dexie Prioritaire');

    const legacyMigrated = await getLocalAgencyById('agency-legacy-99');
    expect(legacyMigrated?.name).toBe('Agence Kolwezi Sud');
    expect(legacyMigrated?.code).toBe('KWZ-09');
    expect(legacyMigrated?.status).toBe('suspended');
    expect(legacyMigrated?.syncStatus).toBe('local');
  });

  it('filtre les agences selon statut, ville, responsable, synchro et calcule les statistiques', async () => {
    await upsertLocalAgencyRecord(
      {
        id: 'ag-1',
        name: 'Agence Goma Birere',
        code: 'GOM-01',
        city: 'Goma',
        managerId: 'mgr-1',
        managerName: 'Alice',
        status: 'active',
      },
      'synced'
    );
    await upsertLocalAgencyRecord(
      {
        id: 'ag-2',
        name: 'Agence Bukavu Kadutu',
        code: 'BKV-01',
        city: 'Bukavu',
        managerId: null,
        managerName: null,
        status: 'suspended',
      },
      'pending'
    );
    await upsertLocalAgencyRecord(
      {
        id: 'ag-3',
        name: 'Agence Goma Himbi',
        code: 'GOM-02',
        city: 'Goma',
        managerId: null,
        managerName: null,
        status: 'inactive',
      },
      'local'
    );

    const gomaOnly = await queryAgenciesDatabase({ city: 'Goma' });
    expect(gomaOnly.agencies).toHaveLength(2);
    expect(gomaOnly.allCount).toBe(3);

    const unassignedPending = await queryAgenciesDatabase({
      managerState: 'unassigned',
      syncStatus: 'pending',
    });
    expect(unassignedPending.agencies).toHaveLength(2);

    const searchRes = await queryAgenciesDatabase({ search: 'kadutu' });
    expect(searchRes.agencies).toHaveLength(1);
    expect(searchRes.agencies[0].id).toBe('ag-2');

    const stats = computeAgencyDatabaseStats(await getAllLocalAgencies());
    expect(stats.total).toBe(3);
    expect(stats.active).toBe(1);
    expect(stats.suspended).toBe(1);
    expect(stats.inactive).toBe(1);
    expect(stats.withoutManagerCount).toBe(2);
    expect(stats.syncedCount).toBe(1);
    expect(stats.pendingSyncCount).toBe(2);
    expect(stats.cities).toEqual(['Bukavu', 'Goma']);
  });

  it('met en file offline syncQueue (entité agency) lors d’une indisponibilité réseau sur create, update et delete', async () => {
    await withFirebaseConfigured(async () => {
      vi.mocked(firestoreModule.setDoc).mockRejectedValueOnce(
        new Error('network unavailable')
      );
      vi.mocked(firestoreModule.updateDoc).mockRejectedValueOnce(
        new Error('network unavailable')
      );
      vi.mocked(firestoreModule.deleteDoc).mockRejectedValueOnce(
        new Error('network unavailable')
      );

      const created = await createAgency({
        id: 'ag-offline-1',
        name: 'Agence Beni Paida',
        code: 'BEN-01',
        city: 'Beni',
        country: 'RD Congo',
        email: 'beni@etsamani.cd',
        observations: 'Ouverture hors-ligne',
        status: 'active',
        actor: { uid: DG_USER.uid, name: DG_USER.displayName, role: DG_USER.role },
      });

      expect(created.id).toBe('ag-offline-1');
      expect(created.syncStatus).toBe('pending');
      expect(created.email).toBe('beni@etsamani.cd');

      await updateAgency('ag-offline-1', {
        status: 'suspended',
        observations: 'Maintenance',
      });
      const afterUpdate = await getLocalAgencyById('ag-offline-1');
      expect(afterUpdate?.status).toBe('suspended');
      expect(afterUpdate?.observations).toBe('Maintenance');
      expect(afterUpdate?.syncStatus).toBe('pending');

      await deleteAgency('ag-offline-1');
      const afterDelete = await getLocalAgencyById('ag-offline-1');
      expect(afterDelete).toBeUndefined();

      const queue = await db.syncQueue.toArray();
      expect(queue.map((q) => `${q.entity}:${q.operation}`)).toEqual([
        'agency:create',
        'agency:update',
        'agency:delete',
      ]);
    });
  });

  it('propage une erreur structurée via handleFirestoreError lors d’un refus permission-denied', async () => {
    await withFirebaseConfigured(async () => {
      const permError = Object.assign(
        new Error('Missing or insufficient permissions'),
        { code: 'permission-denied' }
      );
      vi.mocked(firestoreModule.setDoc).mockRejectedValueOnce(permError);
      vi.mocked(firestoreModule.updateDoc).mockRejectedValueOnce(permError);
      vi.mocked(firestoreModule.deleteDoc).mockRejectedValueOnce(permError);

      await expect(
        createAgencyRecord({ id: 'ag-denied', name: 'Agence Test' })
      ).rejects.toThrow(/Missing or insufficient permissions/);

      await expect(
        updateAgencyRecord('ag-denied', { name: 'Nouveau Nom' })
      ).rejects.toThrow(/Missing or insufficient permissions/);

      await expect(deleteAgencyRecord('ag-denied')).rejects.toThrow(
        /Missing or insufficient permissions/
      );
    });
  });

  it('valide les contraintes du blueprint (nom >= 2 caractères) et synchronise via AgencyService', async () => {
    await expect(createAgencyRecord({ name: 'A' })).rejects.toThrow(
      /au moins 2 caractères|minimum 2 caractères/i
    );

    expect(() => sanitizeAgencyWritePayload({ name: 'X' })).toThrow(
      /au moins 2 caractères/i
    );

    await withFirebaseConfigured(async () => {
      vi.mocked(firestoreModule.getDocs).mockResolvedValue({
        docs: [
          {
            id: 'ag-cloud-1',
            data: () => ({
              id: 'ag-cloud-1',
              name: 'Agence Kinshasa Gombe',
              code: 'KIN-01',
              city: 'Kinshasa',
              country: 'RD Congo',
              status: 'active',
              updatedAt: Date.now(),
            }),
          },
        ],
      } as never);

      vi.mocked(firestoreModule.getDoc).mockResolvedValue({
        exists: () => true,
        id: 'ag-cloud-1',
        data: () => ({
          id: 'ag-cloud-1',
          name: 'Agence Kinshasa Gombe',
          code: 'KIN-01',
          city: 'Kinshasa',
          country: 'RD Congo',
          status: 'active',
        }),
      } as never);

      const list = await getAgencies();
      expect(list).toHaveLength(1);
      expect(list[0].name).toBe('Agence Kinshasa Gombe');

      const single = await getAgency('ag-cloud-1');
      expect(single?.code).toBe('KIN-01');

      const syncRes = await syncAgenciesFromFirestore();
      expect(syncRes.source).toBe('firestore');
      expect(syncRes.agencies[0].syncStatus).toBe('synced');
    });
  });

  it('génère des exports CSV et JSON complets incluant effectifs et statut de synchro', async () => {
    const rec = await upsertLocalAgencyRecord(
      {
        id: 'ag-exp-1',
        name: 'Agence Matadi Port',
        code: 'MAT-01',
        city: 'Matadi',
        country: 'RD Congo',
        email: 'matadi@etsamani.cd',
        status: 'active',
      },
      'synced'
    );

    const csv = buildAgenciesCsvContent([rec], { 'ag-exp-1': 5 });
    expect(csv).toContain('ID;Code;Nom;Ville;Pays;Adresse');
    expect(csv).toContain('ag-exp-1;MAT-01;Agence Matadi Port;Matadi;RD Congo');
    expect(csv).toContain(';5;active;synced;');

    const parsed = JSON.parse(buildAgenciesJsonContent([rec], { 'ag-exp-1': 5 }));
    expect(parsed).toHaveLength(1);
    expect(parsed[0].personnelCount).toBe(5);
    expect(parsed[0].syncStatus).toBe('synced');
    expect(parsed[0].email).toBe('matadi@etsamani.cd');
  });
});
