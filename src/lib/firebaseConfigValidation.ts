export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

export const REQUIRED_FIREBASE_PROJECT_ID = 'ets-amani';
export const REQUIRED_PROJECT_NUMBER = '697171148070';
export const REQUIRED_STORAGE_BUCKET = 'ets-amani.firebasestorage.app';
export const REQUIRED_AUTH_DOMAIN = 'ets-amani.firebaseapp.com';
export const REQUIRED_WEB_APP_ID = '1:697171148070:web:bd1150821e623991ad55e7';
export const REQUIRED_WEB_API_KEY = 'AIzaSyCte0umcFfJNPBdzlT0MbXwDFaEruRv9lI';

export const OFFICIAL_FIREBASE_CONFIG: FirebaseWebConfig = {
  apiKey: REQUIRED_WEB_API_KEY,
  authDomain: REQUIRED_AUTH_DOMAIN,
  projectId: REQUIRED_FIREBASE_PROJECT_ID,
  storageBucket: REQUIRED_STORAGE_BUCKET,
  messagingSenderId: REQUIRED_PROJECT_NUMBER,
  appId: REQUIRED_WEB_APP_ID,
};

export interface FirebaseConfigValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateFirebaseConfig(
  config: Partial<FirebaseWebConfig>
): FirebaseConfigValidationResult {
  const errors: string[] = [];

  const requiredKeys: Array<keyof FirebaseWebConfig> = [
    'apiKey',
    'authDomain',
    'projectId',
    'storageBucket',
    'messagingSenderId',
    'appId',
  ];

  for (const key of requiredKeys) {
    const val = config[key];
    if (typeof val !== 'string' || val.trim().length === 0) {
      errors.push(`Paramètre Firebase manquant : ${key}.`);
    }
  }

  if (config.projectId && config.projectId.trim() !== REQUIRED_FIREBASE_PROJECT_ID) {
    errors.push(
      `Projet Firebase invalide : "${config.projectId}" au lieu de "${REQUIRED_FIREBASE_PROJECT_ID}".`
    );
  }

  if (
    config.messagingSenderId &&
    config.messagingSenderId.trim() !== REQUIRED_PROJECT_NUMBER
  ) {
    errors.push(
      `Numéro de projet Firebase invalide : "${config.messagingSenderId}" au lieu de "${REQUIRED_PROJECT_NUMBER}".`
    );
  }

  if (
    config.storageBucket &&
    config.storageBucket.trim() !== REQUIRED_STORAGE_BUCKET
  ) {
    errors.push(
      `Storage Bucket Firebase invalide : "${config.storageBucket}" au lieu de "${REQUIRED_STORAGE_BUCKET}".`
    );
  }

  if (
    config.authDomain &&
    config.authDomain.trim() !== REQUIRED_AUTH_DOMAIN &&
    config.authDomain.trim() !== 'ets-amani.web.app'
  ) {
    errors.push(
      `Auth Domain Firebase incompatible avec le projet officiel : "${config.authDomain}".`
    );
  }

  if (
    config.appId &&
    !config.appId.trim().startsWith(`1:${REQUIRED_PROJECT_NUMBER}:`)
  ) {
    errors.push(
      `App ID Firebase incompatible avec le projet ${REQUIRED_FIREBASE_PROJECT_ID} (${REQUIRED_PROJECT_NUMBER}).`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
