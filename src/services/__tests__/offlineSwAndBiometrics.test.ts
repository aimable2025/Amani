import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppUser } from '../../types/auth';

const mockRecordAuditLog = vi.fn();

vi.mock('../AuditService', () => ({
  recordAuditLog: (...args: unknown[]) => mockRecordAuditLog(...args),
}));

vi.mock('../../lib/firebase', () => ({
  auth: { currentUser: null },
  isFirebaseConfigured: false,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => false,
  },
  registerPlugin: () => ({
    checkBiometricAvailability: vi.fn(),
    authenticate: vi.fn(),
  }),
}));

import {
  authenticateAgentBiometrics,
  getEnrolledBiometricAgents,
  verifyBiometricIdentity,
} from '../BiometricAuthService';

function createAgentUser(overrides: Partial<AppUser> = {}): AppUser {
  return {
    uid: 'agent-1',
    displayName: 'Agent Kivu',
    email: 'agent.kivu@ets-amani.com',
    role: 'agent',
    category: 'agent',
    function: 'guichetier',
    agencyId: 'ag-goma',
    status: 'active',
    isApproved: true,
    createdAt: Date.now() - 10_000,
    updatedAt: Date.now(),
    permissions: [],
    ...overrides,
  };
}

function loadServiceWorkerHarness(options: {
  initialCaches?: Record<string, Record<string, Response>>;
  fetchImpl: (input: string | Request, init?: RequestInit) => Promise<Response>;
}) {
  const listeners = new Map<string, Array<(event: any) => void>>();
  const store = new Map<string, Map<string, Response>>();

  for (const [cacheName, entries] of Object.entries(options.initialCaches || {})) {
    const map = new Map<string, Response>();
    for (const [k, v] of Object.entries(entries)) {
      map.set(k, v);
    }
    store.set(cacheName, map);
  }

  const cachesMock = {
    open: async (name: string) => {
      if (!store.has(name)) {
        store.set(name, new Map());
      }
      const bucket = store.get(name)!;
      return {
        put: async (key: string | Request, res: Response) => {
          const urlKey = typeof key === 'string' ? key : key.url;
          bucket.set(urlKey, res);
        },
        match: async (key: string | Request) => {
          const urlKey = typeof key === 'string' ? key : key.url;
          return bucket.get(urlKey);
        },
      };
    },
    keys: async () => Array.from(store.keys()),
    delete: async (name: string) => store.delete(name),
  };

  let skippedWaiting = false;
  let claimedClients = false;

  const selfMock: any = {
    location: { origin: 'https://app.ets-amani.com' },
    addEventListener: (type: string, handler: (event: any) => void) => {
      const list = listeners.get(type) || [];
      list.push(handler);
      listeners.set(type, list);
    },
    skipWaiting: async () => {
      skippedWaiting = true;
    },
    clients: {
      claim: async () => {
        claimedClients = true;
      },
      matchAll: async () => [],
      openWindow: async () => null,
    },
    registration: {
      showNotification: vi.fn(),
    },
  };

  const swCode = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf-8');
  vm.runInNewContext(swCode, {
    self: selfMock,
    caches: cachesMock,
    fetch: options.fetchImpl,
    URL,
    Response,
    console,
    Promise,
    Set,
  });

  const dispatch = async (type: string, event: any) => {
    const handlers = listeners.get(type) || [];
    for (const handler of handlers) {
      handler(event);
    }
    if (event._waitPromises?.length) {
      await Promise.all(event._waitPromises);
    }
  };

  return {
    store,
    dispatch,
    didSkipWaiting: () => skippedWaiting,
    didClaimClients: () => claimedClients,
  };
}

describe('Service Worker — cache hors ligne de /logo.png', () => {
  it('précharge /logo.png et /manifest.json à install et purge les anciens caches à activate', async () => {
    const fetchMock = vi.fn(async (url: string | Request) => {
      const href = typeof url === 'string' ? url : url.url;
      if (href === '/logo.png') {
        return new Response('PNGDATA', { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
      if (href === '/manifest.json') {
        return new Response('{"name":"Ets AMANI"}', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${href}`);
    });

    const harness = loadServiceWorkerHarness({
      initialCaches: {
        'ets-amani-sw-v1': { '/logo.png': new Response('OLD') },
        'other-app-cache': { '/keep': new Response('KEEP') },
      },
      fetchImpl: fetchMock,
    });

    const installPromises: Promise<unknown>[] = [];
    await harness.dispatch('install', {
      _waitPromises: installPromises,
      waitUntil: (p: Promise<unknown>) => installPromises.push(p),
    });

    expect(harness.didSkipWaiting()).toBe(true);
    expect(harness.store.get('ets-amani-sw-v2')?.has('/logo.png')).toBe(true);
    expect(harness.store.get('ets-amani-sw-v2')?.has('/manifest.json')).toBe(true);

    const activatePromises: Promise<unknown>[] = [];
    await harness.dispatch('activate', {
      _waitPromises: activatePromises,
      waitUntil: (p: Promise<unknown>) => activatePromises.push(p),
    });

    expect(harness.didClaimClients()).toBe(true);
    expect(harness.store.has('ets-amani-sw-v1')).toBe(false);
    expect(harness.store.has('other-app-cache')).toBe(true);
  });

  it('sert /logo.png depuis le cache hors ligne et ignore les requêtes cross-origin', async () => {
    const offlineFetch = vi.fn(async () => {
      throw new Error('offline');
    });

    const harness = loadServiceWorkerHarness({
      initialCaches: {
        'ets-amani-sw-v2': {
          '/logo.png': new Response('CACHED_LOGO', {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          }),
        },
      },
      fetchImpl: offlineFetch,
    });

    let logoResponse: Promise<Response> | undefined;
    const waitPromises: Promise<unknown>[] = [];
    await harness.dispatch('fetch', {
      request: {
        method: 'GET',
        url: 'https://app.ets-amani.com/logo.png',
        mode: 'no-cors',
      },
      _waitPromises: waitPromises,
      waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
      respondWith: (p: Promise<Response>) => {
        logoResponse = p;
      },
    });

    expect(logoResponse).toBeDefined();
    const resolved = await logoResponse!;
    expect(resolved.status).toBe(200);
    expect(await resolved.text()).toBe('CACHED_LOGO');

    // Cross-origin (Firestore) ne doit jamais être intercepté
    let crossOriginIntercepted = false;
    await harness.dispatch('fetch', {
      request: {
        method: 'GET',
        url: 'https://firestore.googleapis.com/v1/projects/ets-amani/databases',
        mode: 'cors',
      },
      waitUntil: () => {},
      respondWith: () => {
        crossOriginIntercepted = true;
      },
    });
    expect(crossOriginIntercepted).toBe(false);
  });

  it('retourne une page hors ligne 503 propre si la navigation échoue sans shell en cache', async () => {
    const harness = loadServiceWorkerHarness({
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });

    let navResponse: Promise<Response> | undefined;
    await harness.dispatch('fetch', {
      request: {
        method: 'GET',
        url: 'https://app.ets-amani.com/dashboard/agent',
        mode: 'navigate',
      },
      waitUntil: () => {},
      respondWith: (p: Promise<Response>) => {
        navResponse = p;
      },
    });

    expect(navResponse).toBeDefined();
    const res = await navResponse!;
    expect(res.status).toBe(503);
    const html = await res.text();
    expect(html).toContain('Ets AMANI');
  });
});

describe('BiometricAuthService — résilience hors ligne', () => {
  const credentialBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const credentialBase64Url = btoa(String.fromCharCode(...credentialBytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');

  beforeEach(() => {
    localStorage.clear();
    mockRecordAuditLog.mockReset();
    mockRecordAuditLog.mockResolvedValue({});

    const fakeWindow = {
      location: { hostname: 'app.ets-amani.com' },
      crypto: {
        getRandomValues: (arr: Uint8Array) => {
          arr.fill(7);
          return arr;
        },
      },
      PublicKeyCredential: {
        isUserVerifyingPlatformAuthenticatorAvailable: vi.fn().mockResolvedValue(true),
      },
    };

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: fakeWindow,
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        userAgent: 'Android Chrome Mobile',
        credentials: { get: vi.fn() },
      },
    });
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      writable: true,
      value: fakeWindow.crypto,
    });
  });

  afterEach(() => {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete (globalThis as any).window;
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    if (originalCrypto) Object.defineProperty(globalThis, 'crypto', originalCrypto);
  });

  it('valide WebAuthn hors ligne avec allowCredentials exactement dimensionné même si recordAuditLog échoue', async () => {
    localStorage.setItem(
      'ets_amani_enrolled_biometrics',
      JSON.stringify([
        {
          uid: 'agent-1',
          displayName: 'Agent Kivu',
          email: 'agent.kivu@ets-amani.com',
          role: 'agent',
          function: 'guichetier',
          agencyId: 'ag-goma',
          agencyName: 'Goma',
          credentialId: credentialBase64Url,
          enrolledAt: Date.now() - 10_000,
          biometricType: 'fingerprint',
        },
      ])
    );

    const getCredMock = vi.fn().mockResolvedValue({ id: credentialBase64Url });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { get: getCredMock },
    });

    mockRecordAuditLog.mockRejectedValueOnce(new Error('IndexedDB temporairement indisponible'));

    const res = await verifyBiometricIdentity({
      user: createAgentUser(),
      actionTitle: 'Validation transfert',
      actionDescription: 'Transfert inter-agence 500 USD',
    });

    expect(res.verified).toBe(true);
    expect(res.methodUsed).toBe('webauthn_hardware');

    const callArg = getCredMock.mock.calls[0][0];
    expect(callArg.publicKey.allowCredentials[0].id.byteLength).toBe(credentialBytes.byteLength);
  });

  it('bloque toute usurpation de profil sur un terminal enrôlé pour un autre agent hors ligne', async () => {
    localStorage.setItem(
      'ets_amani_enrolled_biometrics',
      JSON.stringify([
        {
          uid: 'agent-owner',
          displayName: 'Titulaire Officiel',
          email: 'titulaire@ets-amani.com',
          role: 'agent',
          credentialId: credentialBase64Url,
          enrolledAt: Date.now() - 10_000,
          biometricType: 'fingerprint',
        },
      ])
    );

    await expect(
      verifyBiometricIdentity({
        user: createAgentUser({ uid: 'agent-intruder', email: 'intruder@ets-amani.com' }),
        actionTitle: 'Clôture caisse',
        actionDescription: 'Test anti-usurpation',
      })
    ).rejects.toThrow(/Usurpation suspectée/i);
  });

  it('retourne un message précis sur NotSupportedError et un profil minimal non privilégié à la connexion biométrique', async () => {
    localStorage.setItem(
      'ets_amani_enrolled_biometrics',
      JSON.stringify([
        {
          uid: 'agent-1',
          displayName: 'Agent Kivu',
          email: 'agent.kivu@ets-amani.com',
          role: 'agent',
          function: 'guichetier',
          agencyId: 'ag-goma',
          credentialId: credentialBase64Url,
          enrolledAt: Date.now() - 10_000,
          biometricType: 'fingerprint',
        },
      ])
    );

    expect(getEnrolledBiometricAgents()).toHaveLength(1);

    const unsupportedErr = new Error('Not supported');
    unsupportedErr.name = 'NotSupportedError';
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { get: vi.fn().mockRejectedValue(unsupportedErr) },
    });

    await expect(authenticateAgentBiometrics('agent-1')).rejects.toThrow(
      /indisponible dans ce contexte navigateur hors ligne/i
    );

    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { get: vi.fn().mockResolvedValue({ id: credentialBase64Url }) },
    });

    const authRes = await authenticateAgentBiometrics('agent-1');
    expect(authRes.success).toBe(true);
    expect(authRes.appUser.status).toBe('pending');
    expect(authRes.appUser.isApproved).toBe(false);
    expect(authRes.appUser.permissions).toEqual([]);
  });
});
