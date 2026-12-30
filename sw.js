// Service worker minimal — met en cache les fichiers statiques de l'appli
// pour un chargement plus rapide et un semblant de résilience hors-ligne.
// NOTE : les données (Firebase) ne sont PAS mises en cache ici ; l'app
// reste dépendante d'une connexion internet pour lire/écrire des données
// réelles. Un vrai mode hors-ligne façon Maci Pressing (localStorage +
// synchronisation différée) serait la prochaine étape si Hamdallaye a
// une connectivité instable sur le terrain.

const CACHE_NAME = 'meridien-collecte-v2026-12-30-1';
const FICHIERS_STATIQUES = ['./index.html', './manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(FICHIERS_STATIQUES))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Ne touche pas aux requêtes vers Firebase/Google APIs — toujours réseau.
  if (event.request.url.includes('googleapis.com') || event.request.url.includes('firebaseio.com')) {
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});

