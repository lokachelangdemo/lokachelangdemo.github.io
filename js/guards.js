import { auth, db, getBasePath } from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import { doc, getDoc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { applyTheme, getCachedSettings, setCachedSettings, showToast } from "./utilities.js";

export async function loadWebsiteSettings() {
  const cached = getCachedSettings();
  if (cached) {
    applyTheme(cached.defaultTheme || "light", cached.themeColors || {});
    return cached;
  }
  const snap = await getDoc(doc(db, "websiteSettings", "global"));
  const data = snap.exists() ? snap.data() : {
    siteName: "ExamCraft Academy",
    defaultTheme: "blue",
    registrationEnabled: true,
    leaderboardEnabled: true,
    allowProfileEdit: true,
    mandatoryEbookCompletion: false
  };
  setCachedSettings(data);
  applyTheme(data.defaultTheme || "light", data.themeColors || {});
  return data;
}

export function requireAuth({ allowedRoles = ["student", "admin"], onReady } = {}) {
  const base = getBasePath();
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      window.location.replace(`${base}login.html`);
      return;
    }
    try {
      const snap = await getDoc(doc(db, "users", user.uid));
      if (!snap.exists()) {
        await signOut(auth);
        window.location.replace(`${base}login.html?reason=profile_missing`);
        return;
      }
      const profile = { id: snap.id, ...snap.data() };
      if (profile.status === "inactive" || profile.status === "suspended") {
        await signOut(auth);
        window.location.replace(`${base}login.html?reason=inactive`);
        return;
      }
      if (!allowedRoles.includes(profile.role)) {
        const dest = profile.role === "admin" ? `${base}admin/dashboard.html` : `${base}student/dashboard.html`;
        window.location.replace(dest);
        return;
      }

      const settings = await loadWebsiteSettings();
      applyTheme(profile.preferences?.theme || profile.theme || settings.defaultTheme || "light", settings.themeColors || {});
      const density = profile.preferences?.density;
      if (density) document.documentElement.dataset.density = density;

      // Throttled activity heartbeat (once per 10 mins)
      const lastBeat = Number(sessionStorage.getItem("slp_last_beat") || 0);
      if (Date.now() - lastBeat > 10 * 60 * 1000) {
        sessionStorage.setItem("slp_last_beat", String(Date.now()));
        updateDoc(doc(db, "users", user.uid), { lastActiveAt: serverTimestamp() }).catch(() => {});
      }

      hydrateShellUI(user, profile, settings);
      if (typeof onReady === "function") onReady(user, profile, settings);
    } catch (err) {
      console.error(err);
      showToast("Session verification failed.", "error");
    }
  });
}

function hydrateShellUI(user, profile, settings) {
  const base = getBasePath();
  document.querySelectorAll("[data-site-name]").forEach((el) => (el.textContent = settings.siteName || "ExamCraft Academy"));
  document.querySelectorAll("[data-user-name]").forEach((el) => (el.textContent = profile.name || user.email));
  document.querySelectorAll("[data-user-role]").forEach((el) => (el.textContent = (profile.role || "student").toUpperCase()));
  document.querySelectorAll("[data-user-avatar]").forEach((el) => {
    el.src = profile.photoURL || `${base}assets/images/default-avatar.png`;
  });

  // Sidebar collapse & mobile drawer
  const sidebar = document.getElementById("sidebar");
  const overlay = document.getElementById("sidebar-overlay");
  document.getElementById("sidebar-toggle")?.addEventListener("click", () => {
    if (window.innerWidth <= 900) {
      sidebar?.classList.toggle("mobile-open");
      overlay?.classList.toggle("show");
    } else {
      sidebar?.classList.toggle("collapsed");
    }
  });
  overlay?.addEventListener("click", () => {
    sidebar?.classList.remove("mobile-open");
    overlay?.classList.remove("show");
  });

  // Profile dropdown & logout
  const ddBtn = document.getElementById("profile-menu-btn");
  const ddMenu = document.getElementById("profile-dropdown");
  ddBtn?.addEventListener("click", () => ddMenu?.classList.toggle("open"));
  document.getElementById("logout-btn")?.addEventListener("click", async () => {
    await signOut(auth);
    window.location.replace(`${base}login.html`);
  });
}