/**
 * GitHub Pages-safe Service Worker registration helper.
 * Computes the repository base path from the current location so `./sw.js`
 * resolves cleanly under /<repo-name>/ subpaths and custom domains.
 */

function resolveRepoBasePath() {
  const { pathname } = window.location;
  const segments = pathname.split("/").filter(Boolean);
  const topDirs = new Set(["admin", "student", "js", "css", "assets"]);

  // On GitHub Pages project sites, pathname starts with /<repo-name>/...
  if (segments.length > 0 && !segments[0].endsWith(".html") && !topDirs.has(segments[0])) {
    return `/${segments[0]}/`;
  }
  return "./";
}

function showUpdateBanner(registration, onUpdateReady) {
  const waiting = registration.waiting;
  if (!waiting) return;

  if (typeof onUpdateReady === "function") {
    onUpdateReady(() => {
      waiting.postMessage({ type: "SKIP_WAITING" });
    });
    return;
  }

  // Non-blocking fallback toast if no custom callback is supplied
  const container = document.getElementById("toast-container");
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = "toast toast-info";
  toast.innerHTML = `
    <span>A new ExamCraft version is ready.</span>
    <button type="button" class="btn btn-sm btn-primary" id="sw-reload-btn">Refresh</button>
  `;
  toast.querySelector("#sw-reload-btn")?.addEventListener("click", () => {
    waiting.postMessage({ type: "SKIP_WAITING" });
  });
  container.appendChild(toast);
}

export async function registerServiceWorker({ onUpdateReady = null } = {}) {
  if (!("serviceWorker" in navigator)) return null;

  const isLocalhost = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  if (window.location.protocol !== "https:" && !isLocalhost) return null;

  const basePath = resolveRepoBasePath();
  const swUrl = basePath === "./" ? "./sw.js" : `${basePath}sw.js`;
  const scope = basePath === "./" ? "./" : basePath;

  try {
    const registration = await navigator.serviceWorker.register(swUrl, { scope });

    if (registration.waiting) {
      showUpdateBanner(registration, onUpdateReady);
    }

    registration.addEventListener("updatefound", () => {
      const installing = registration.installing;
      if (!installing) return;

      installing.addEventListener("statechange", () => {
        if (installing.state === "installed" && navigator.serviceWorker.controller) {
          showUpdateBanner(registration, onUpdateReady);
        }
      });
    });

    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    return registration;
  } catch (err) {
    console.warn("Service worker registration failed:", err);
    return null;
  }
}