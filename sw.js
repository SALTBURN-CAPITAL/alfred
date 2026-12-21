// Service worker ALFRED : met en cache l'application elle-même pour l'ouvrir hors ligne.
// Les données (Supabase) ne passent jamais par ce cache.
const CACHE = "alfred-shell-0.5.0";
const SHELL = [
  "./",
  "./index.html",
  "./app.js",
  "./config.js",
  "./vendor/supabase-2.120.1.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/logo-a.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  // Réseau d'abord, en revalidant auprès du serveur (pas de copie périmée du navigateur),
  // cache en secours hors ligne.
  event.respondWith(
    fetch(new Request(event.request.url, { cache: "no-cache", credentials: "same-origin" }))
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || caches.match("./index.html"))),
  );
});
