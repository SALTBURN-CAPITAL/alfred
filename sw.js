// Service worker ALFRED : met en cache l'application elle-même pour l'ouvrir hors ligne.
// Les données (Supabase) ne passent jamais par ce cache.
// Affiche aussi la notification « Briefing prêt » (Web Push), dont le contenu arrive chiffré.
const CACHE = "alfred-shell-0.7.0";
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

// Notification reçue : titre et texte courts, ouverture d'ALFRED au toucher.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === "string" && data.title ? data.title.slice(0, 80) : "ALFRED";
  const body = typeof data.body === "string" && data.body ? data.body.slice(0, 200) : "Votre briefing du jour est prêt.";
  const url = typeof data.url === "string" && data.url.startsWith("./") ? data.url : "./";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "icons/icon-192.png",
      badge: "icons/icon-192.png",
      tag: typeof data.tag === "string" ? data.tag.slice(0, 40) : "alfred",
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "./", self.registration.scope).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (client.url.startsWith(self.registration.scope) && "focus" in client) {
          if ("navigate" in client) client.navigate(target).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
