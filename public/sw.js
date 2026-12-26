/**
 * Service Worker pour Ets AMANI
 * Gère la mise en cache hors ligne des ressources critiques (/logo.png, /manifest.json)
 * ainsi que les notifications push locales et d'arrière-plan pour les agents.
 */

const CACHE_NAME = 'ets-amani-sw-v2';
const PRECACHE_ASSETS = ['/logo.png', '/manifest.json'];
const CACHE_FIRST_PATHS = new Set(['/logo.png', '/manifest.json']);

function shouldBypassCache(url) {
  return (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/@vite') ||
    url.pathname.startsWith('/@react-refresh') ||
    url.pathname.startsWith('/node_modules/')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        await Promise.allSettled(
          PRECACHE_ASSETS.map(async (assetUrl) => {
            const response = await fetch(assetUrl, { cache: 'reload' });
            if (response && response.ok) {
              await cache.put(assetUrl, response.clone());
            }
          })
        );
      } catch (err) {
        console.warn('[Ets AMANI SW] Pré-chargement partiel du cache :', err);
      }
      // Activation immédiate sans attendre la fermeture des anciens clients
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cacheKeys = await caches.keys();
        await Promise.all(
          cacheKeys
            .filter((key) => key.startsWith('ets-amani-sw-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        );
      } catch (err) {
        console.warn('[Ets AMANI SW] Nettoyage des anciens caches ignoré :', err);
      }
      await self.clients.claim();
      console.log('[Ets AMANI SW] Service Worker activé, cache prêt et contrôleur de clients actif.');
    })()
  );
});

// Interception des requêtes GET same-origin pour garantir la disponibilité hors ligne du logo officiel
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Ne jamais intercepter les requêtes cross-origin (Firebase, Firestore, API externes)
  if (url.origin !== self.location.origin) return;
  if (shouldBypassCache(url)) return;

  // Stratégie Cache-First (+ rafraîchissement en arrière-plan) pour /logo.png et /manifest.json
  if (CACHE_FIRST_PATHS.has(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(url.pathname);
        if (cached) {
          // Rafraîchissement silencieux en arrière-plan si le réseau est disponible
          event.waitUntil(
            fetch(request)
              .then((networkResponse) => {
                if (networkResponse && networkResponse.ok) {
                  return cache.put(url.pathname, networkResponse.clone());
                }
              })
              .catch(() => {})
          );
          return cached;
        }

        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok) {
            await cache.put(url.pathname, networkResponse.clone());
          }
          return networkResponse;
        } catch (err) {
          const fallback = await cache.match(url.pathname);
          if (fallback) return fallback;
          throw err;
        }
      })()
    );
    return;
  }

  // Stratégie Network-First avec repli cache pour la navigation applicative hors ligne
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok) {
            await cache.put('/', networkResponse.clone());
          }
          return networkResponse;
        } catch {
          const cachedShell = (await cache.match(request)) || (await cache.match('/'));
          if (cachedShell) return cachedShell;
          return new Response(
            '<!doctype html><html lang="fr"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ets AMANI — Hors ligne</title></head><body style="font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center"><div><h1 style="font-size:20px;margin:0 0 8px">Ets AMANI</h1><p style="font-size:14px;color:#94a3b8;margin:0">Connexion indisponible. Réessayez dès que le réseau est rétabli.</p></div></body></html>',
            {
              status: 503,
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            }
          );
        }
      })()
    );
  }
});

// Écoute des messages venant de l'application (ex: demande d'émission de notification locale)
self.addEventListener('message', (event) => {
  if (!event.data) return;

  if (event.data.type === 'SHOW_LOCAL_NOTIFICATION') {
    const { title, options } = event.data;
    event.waitUntil(
      self.registration.showNotification(title, {
        icon: '/logo.png',
        badge: '/logo.png',
        vibrate: [250, 100, 250, 100, 250],
        requireInteraction: options?.requireInteraction ?? true,
        ...options,
      })
    );
  }
});

// Gestion du clic sur une notification par l'agent
self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const action = event.action;
  const data = notification.data || {};
  notification.close();

  // Cible de navigation
  const targetUrl = data.url || '/dashboard/agent';

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      // Si une fenêtre Ets AMANI est déjà ouverte, on la focalise
      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client && targetUrl) {
            // Transmettre l'événement de clic à la fenêtre cliente
            client.postMessage({
              type: 'NOTIFICATION_CLICKED',
              data,
              action,
            });
            return client.navigate(targetUrl);
          }
          return;
        }
      }

      // Sinon, on ouvre une nouvelle fenêtre
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })()
  );
});

// Gestion des notifications Push distantes (si abonnement Web Push actif)
self.addEventListener('push', (event) => {
  let payload = {
    title: '🚨 Ets AMANI — Nouvelle Opération Urgente',
    body: 'Une tâche opérationnelle prioritaire nécessite votre attention immédiate.',
    data: { url: '/dashboard/agent' },
  };

  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/logo.png',
      badge: '/logo.png',
      vibrate: [300, 100, 300, 100, 300],
      requireInteraction: true,
      tag: payload.tag || `op-${Date.now()}`,
      data: payload.data || { url: '/dashboard/agent' },
      actions: [
        { action: 'open', title: 'Voir l’opération' },
        { action: 'dismiss', title: 'Ignorer' },
      ],
    })
  );
});
