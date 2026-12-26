/* Service Worker for ExamCraft (GitHub Pages subpath-safe).
   Bump CACHE_VERSION on every deploy. */
const CACHE_VERSION = "examcraft-v1.2.0";
const STATIC_CACHE = `static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `runtime-${CACHE_VERSION}`;

const PRECACHE_ASSETS = [
  "./",
  "./forgot-password.html",
  "./index.html",
  "./login.html",
  "./manifest.webmanifest",
  "./register.html",
  "./admin/categories.html",
  "./admin/dashboard.html",
  "./admin/ebooks.html",
  "./admin/import-export.html",
  "./admin/leaderboard.html",
  "./admin/mcqs.html",
  "./admin/mock-tests.html",
  "./admin/results.html",
  "./admin/settings.html",
  "./admin/students.html",
  "./admin/subjects.html",
  "./css/admin.css",
  "./css/dashboard.css",
  "./css/global.css",
  "./css/responsive.css",
  "./css/student.css",
  "./css/themes.css",
  "./js/admin-dashboard.js",
  "./js/auth.js",
  "./js/categories.js",
  "./js/ebooks.js",
  "./js/exam-engine.js",
  "./js/firebase-config.js",
  "./js/guards.js",
  "./js/mock-tests.js",
  "./js/notifications.js",
  "./js/student-dashboard.js",
  "./js/subjects.js",
  "./js/sw-register.js",
  "./js/utilities.js",
  "./student/dashboard.html",
  "./student/ebooks.html",
  "./student/exam.html",
  "./student/leaderboard.html",
  "./student/mock-tests.html",
  "./student/practice.html",
  "./student/profile.html",
  "./student/reader.html",
  "./student/results.html",
  "./student/settings.html",
  "./student/subjects.html",
  "./assets/images/default-avatar.png",
  "./assets/images/icon-192.png",
  "./assets/images/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) =>
      // One missing file must not abort the whole precache (cache.addAll is all-or-nothing)
      Promise.allSettled(
        PRECACHE_ASSETS.map((u) => cache.add(new Request(u, { cache: "reload" })))
      ).then((results) => {
        const failed = PRECACHE_ASSETS.filter((_, i) => results[i].status === "rejected");
        if (failed.length) console.warn("SW precache skipped:", failed);
      })
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== STATIC_CACHE && k !== RUNTIME_CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function remember(request, response) {
  if (response && response.ok) {
    const copy = response.clone();
    caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Firebase, CDNs, APIs: never touched

  // Images: stale-while-revalidate
  if (request.destination === "image") {
    event.respondWith(
      caches.match(request).then((cached) => {
        const net = fetch(request).then((r) => remember(request, r)).catch(() => cached);
        return cached || net;
      })
    );
    return;
  }

  // HTML, JS, CSS, manifest: network-first, so modules never mix old and new versions
  event.respondWith(
    fetch(request)
      .then((r) => remember(request, r))
      .catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === "navigate") {
          const home = await caches.match("./index.html");
          if (home) return home;
        }
        return new Response("Offline", { status: 503, statusText: "Offline" });
      })
  );
});
