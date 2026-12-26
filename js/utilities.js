export function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function showToast(message, type = "info", duration = 3500) {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.className = "toast-container";
    document.body.appendChild(container);
  }
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add("show"));
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 250);
  }, duration);
}

export function confirmDialog({ title = "Confirm Action", message = "Are you sure?", confirmText = "Confirm", danger = false }) {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop open";
    backdrop.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true">
        <h3>${escapeHTML(title)}</h3>
        <p class="mt-2">${escapeHTML(message)}</p>
        <div class="modal-actions mt-4">
          <button type="button" class="btn btn-secondary" data-cancel>Cancel</button>
          <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"}" data-ok>${escapeHTML(confirmText)}</button>
        </div>
      </div>
    `;
    const cleanup = (val) => {
      backdrop.remove();
      resolve(val);
    };
    backdrop.querySelector("[data-cancel]").addEventListener("click", () => cleanup(false));
    backdrop.querySelector("[data-ok]").addEventListener("click", () => cleanup(true));
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) cleanup(false); });
    document.body.appendChild(backdrop);
  });
}

export async function compressImageFile(file, maxWidth = 800, quality = 0.78) {
  if (!file || !file.type.startsWith("image/")) throw new Error("Invalid image file.");
  if (file.size > 5 * 1024 * 1024) throw new Error("Image exceeds 5 MB limit.");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxWidth / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality));
}

export function applyTheme(themeName = "light", customTokens = {}) {
  const valid = ["light", "dark", "grey", "colorful", "blue", "green"];
  const theme = valid.includes(themeName) ? themeName : "light";
  document.documentElement.setAttribute("data-theme", theme);
  const root = document.documentElement.style;
  if (customTokens.primary) root.setProperty("--brand-primary", customTokens.primary);
  if (customTokens.secondary) root.setProperty("--brand-secondary", customTokens.secondary);
  if (customTokens.accent) root.setProperty("--brand-accent", customTokens.accent);
  if (customTokens.sidebar) root.setProperty("--sidebar-bg", customTokens.sidebar);
}

export function getCachedSettings() {
  try {
    const raw = localStorage.getItem("slp_website_settings");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.ts > 15 * 60 * 1000) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function setCachedSettings(data) {
  try {
    localStorage.setItem("slp_website_settings", JSON.stringify({ ts: Date.now(), data }));
  } catch {}
}

export function formatDuration(seconds = 0) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}