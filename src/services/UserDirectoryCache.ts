import { useSyncExternalStore } from 'react';
import { db } from '../lib/db';

export interface CachedUserAvatarEntry {
  uid: string;
  displayName: string;
  photoURL?: string | null;
}

interface DirectorySnapshot {
  version: number;
  byUid: Map<string, CachedUserAvatarEntry>;
  byName: Map<string, CachedUserAvatarEntry>;
}

let snapshot: DirectorySnapshot = {
  version: 0,
  byUid: new Map(),
  byName: new Map(),
};

const listeners = new Set<() => void>();
let initialized = false;
let refreshPromise: Promise<void> | null = null;
let lastRefreshAt = 0;

function normalizeNameKey(name?: string | null): string {
  return (name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function emitChange(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore
    }
  });
}

function upsertEntry(
  byUid: Map<string, CachedUserAvatarEntry>,
  byName: Map<string, CachedUserAvatarEntry>,
  entry: { uid?: string | null; displayName?: string | null; photoURL?: string | null },
  preferOverwrite = false
): void {
  const uid = (entry.uid || '').trim();
  const displayName = (entry.displayName || '').trim();
  const photoURL = entry.photoURL && entry.photoURL.trim() ? entry.photoURL.trim() : null;

  if (!uid && !displayName) return;

  const existingUid = uid ? byUid.get(uid) : undefined;
  const normalizedEntry: CachedUserAvatarEntry = {
    uid: uid || existingUid?.uid || '',
    displayName: displayName || existingUid?.displayName || 'Utilisateur',
    photoURL: photoURL ?? (preferOverwrite ? null : existingUid?.photoURL ?? null),
  };

  if (uid) {
    if (preferOverwrite || !existingUid || (!existingUid.photoURL && normalizedEntry.photoURL)) {
      byUid.set(uid, normalizedEntry);
    }
  }

  const nameKey = normalizeNameKey(normalizedEntry.displayName);
  if (nameKey) {
    const existingName = byName.get(nameKey);
    if (preferOverwrite || !existingName || (!existingName.photoURL && normalizedEntry.photoURL)) {
      byName.set(nameKey, normalizedEntry);
    }
  }
}

export async function refreshUserDirectoryCache(): Promise<void> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    const nextByUid = new Map<string, CachedUserAvatarEntry>();
    const nextByName = new Map<string, CachedUserAvatarEntry>();

    // 1. Utilisateurs locaux Dexie (base principale hors-ligne)
    try {
      const localUsers = await db.users.toArray();
      for (const u of localUsers) {
        upsertEntry(nextByUid, nextByName, u, false);
      }
    } catch {
      // Environnement sans IndexedDB (ex: Vitest)
    }

    // 2. Cache localStorage historique des utilisateurs gérés
    try {
      if (typeof localStorage !== 'undefined') {
        const rawManaged = localStorage.getItem('ets_amani_local_managed_users');
        if (rawManaged) {
          const parsed = JSON.parse(rawManaged);
          if (Array.isArray(parsed)) {
            for (const u of parsed) {
              if (u && typeof u === 'object') {
                upsertEntry(
                  nextByUid,
                  nextByName,
                  u as { uid?: string; displayName?: string; photoURL?: string | null },
                  false
                );
              }
            }
          }
        }

        // 3. Session active (prioritaire pour refléter immédiatement la photo mise à jour)
        const rawSession = localStorage.getItem('ets_amani_session_user');
        if (rawSession) {
          const parsedSession = JSON.parse(rawSession) as {
            uid?: string;
            displayName?: string;
            photoURL?: string | null;
          };
          if (parsedSession && (parsedSession.uid || parsedSession.displayName)) {
            upsertEntry(nextByUid, nextByName, parsedSession, true);
          }
        }
      }
    } catch {
      // ignore
    }

    lastRefreshAt = Date.now();
    snapshot = {
      version: snapshot.version + 1,
      byUid: nextByUid,
      byName: nextByName,
    };
    emitChange();
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

export function notifyUserDirectoryUpdated(activeUser?: {
  uid?: string | null;
  displayName?: string | null;
  photoURL?: string | null;
} | null): void {
  if (activeUser && (activeUser.uid || activeUser.displayName)) {
    const nextByUid = new Map(snapshot.byUid);
    const nextByName = new Map(snapshot.byName);
    upsertEntry(nextByUid, nextByName, activeUser, true);
    snapshot = {
      version: snapshot.version + 1,
      byUid: nextByUid,
      byName: nextByName,
    };
    emitChange();
  }
  void refreshUserDirectoryCache();
}

function ensureInitialized(): void {
  if (initialized) {
    if (Date.now() - lastRefreshAt > 15_000) {
      void refreshUserDirectoryCache();
    }
    return;
  }
  initialized = true;
  if (typeof window !== 'undefined') {
    window.addEventListener('amani-users-updated', () => {
      void refreshUserDirectoryCache();
    });
    window.addEventListener('focus', () => {
      void refreshUserDirectoryCache();
    });
  }
  void refreshUserDirectoryCache();
}

function subscribe(listener: () => void): () => void {
  ensureInitialized();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): DirectorySnapshot {
  ensureInitialized();
  return snapshot;
}

export function resolveActorPhoto(params: {
  uid?: string | null;
  name?: string | null;
  photoURL?: string | null;
}): string | null {
  if (params.photoURL && params.photoURL.trim()) {
    return params.photoURL.trim();
  }
  const uidKey = (params.uid || '').trim();
  if (uidKey) {
    const byUidMatch = snapshot.byUid.get(uidKey);
    if (byUidMatch?.photoURL) {
      return byUidMatch.photoURL;
    }
  }
  const nameKey = normalizeNameKey(params.name);
  if (nameKey) {
    const byNameMatch = snapshot.byName.get(nameKey);
    if (byNameMatch?.photoURL) {
      return byNameMatch.photoURL;
    }
  }
  return null;
}

export function useUserAvatarLookup(
  uid?: string | null,
  name?: string | null,
  explicitPhotoURL?: string | null
): string | null {
  const dir = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (explicitPhotoURL && explicitPhotoURL.trim()) {
    return explicitPhotoURL.trim();
  }
  const uidKey = (uid || '').trim();
  if (uidKey) {
    const match = dir.byUid.get(uidKey);
    if (match?.photoURL) {
      return match.photoURL;
    }
  }
  const nameKey = normalizeNameKey(name);
  if (nameKey) {
    const match = dir.byName.get(nameKey);
    if (match?.photoURL) {
      return match.photoURL;
    }
  }
  return null;
}
