/* Service Worker for ExamCraft (GitHub Pages subpath-safe) */
const CACHE_VERSION = "examcraft-v1.0.0";
const STATIC_CACHE = `static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `runtime-${CACHE_VERSION}`;

const PRECACHE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/global.css",
  "./css/themes.css",
  "./css/dashboard.css",
  "./css/admin.css",
  "./css/responsive.css",
  "./js/firebase-config.js",
  "./js/guards.js",
  "./js/utilities.js",
  "./js/notifications.js",
  "./js/subjects.js",
  "./js/categories.js",
  "./js/ebooks.js",
  "./js/mock-tests.js",
  "./admin/subjects.html",
  "./admin/categories.html",
  "./admin/ebooks.html",
  "./admin/mock-tests.html",
  "./admin/import-export.html",
  "./student/ebooks.html",
  "./student/reader.html",
  "./student/exam.html",
  "./student/results.html",
  "./student/profile.html",
  "./assets/images/default-avatar.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_ASSETS.map((u) => new Request(u, { cache: "reload" }))))
      .catch((err) => {
        console.warn("SW precache skipped some assets:", err);
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== STATIC_CACHE && k !== RUNTIME_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;

  // Never cache Firestore/Auth/API traffic or cross-origin requests
  if (!sameOrigin || url.pathname.includes("/google.firestore.") || url.hostname.endsWith("googleapis.com")) {
    return;
  }

  // HTML navigations: network-first with offline cache fallback
  if (request.mode === "navigate" || request.destination === "document") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          return cached || caches.match("./index.html");
        })
    );
    return;
  }

  // Static assets (CSS, JS, images, manifest): stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});