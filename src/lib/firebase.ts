import { deleteApp, getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
  inMemoryPersistence,
  signOut,
  type Auth,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import {
  OFFICIAL_FIREBASE_CONFIG,
  REQUIRED_FIREBASE_PROJECT_ID,
  REQUIRED_PROJECT_NUMBER,
  REQUIRED_STORAGE_BUCKET,
  validateFirebaseConfig,
} from './firebaseConfigValidation';

export {
  REQUIRED_FIREBASE_PROJECT_ID,
  REQUIRED_PROJECT_NUMBER,
  REQUIRED_STORAGE_BUCKET,
};

export const firebaseConfig = {
  apiKey:
    import.meta.env.VITE_FIREBASE_API_KEY || OFFICIAL_FIREBASE_CONFIG.apiKey,
  authDomain:
    import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ||
    OFFICIAL_FIREBASE_CONFIG.authDomain,
  projectId:
    import.meta.env.VITE_FIREBASE_PROJECT_ID || REQUIRED_FIREBASE_PROJECT_ID,
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || REQUIRED_STORAGE_BUCKET,
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || REQUIRED_PROJECT_NUMBER,
  appId:
    import.meta.env.VITE_FIREBASE_APP_ID || OFFICIAL_FIREBASE_CONFIG.appId,
};

const configValidation = validateFirebaseConfig(firebaseConfig);
export const isFirebaseConfigured = configValidation.valid;

if (!configValidation.valid) {
  throw new Error(
    `[Ets AMANI] Configuration Firebase invalide : ${configValidation.errors.join(' ')}`
  );
}

// Initialisation unique de l'application Firebase [DEFAULT]
const app: FirebaseApp = (() => {
  const defaultApp = getApps().find((candidate) => candidate.name === '[DEFAULT]');
  if (defaultApp) {
    return defaultApp;
  }
  return getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
})();

// Authentification multi-appareils avec persistance locale fiable (IndexedDB -> LocalStorage)
export const auth: Auth = (() => {
  try {
    return initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
    });
  } catch {
    return getAuth(app);
  }
})();

// Firestore : initialisation unique avec persistance locale
const firestoreInstance = (() => {
  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
      experimentalAutoDetectLongPolling: true,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.toLowerCase().includes('already')
    ) {
      return getFirestore(app);
    }
    throw error;
  }
})();

export const firestore = firestoreInstance;
export const firestoreDb = firestore;
export const db = firestore;

// Cloud Storage
export const storage = getStorage(app);

/**
 * Exécute une opération Auth administrative (ex: création d'un utilisateur par le SysAdmin)
 * dans une instance secondaire isolée avec persistance en mémoire uniquement,
 * sans jamais perturber la session active sur l'appareil courant.
 */
export async function runWithSecondaryAuth<T>(
  label: string,
  callback: (secondaryAuth: Auth) => Promise<T>
): Promise<T> {
  const appName = `${label}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, appName);
  let secondaryAuth: Auth;
  try {
    secondaryAuth = initializeAuth(secondaryApp, {
      persistence: inMemoryPersistence,
    });
  } catch {
    secondaryAuth = getAuth(secondaryApp);
  }

  try {
    return await callback(secondaryAuth);
  } finally {
    await signOut(secondaryAuth).catch(() => {});
    await deleteApp(secondaryApp).catch(() => {});
  }
}

export default app;

