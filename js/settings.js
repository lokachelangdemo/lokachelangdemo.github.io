import { db, auth, storage } from "./firebase-config.js";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  addDoc,
  collection,
  getDocs,
  query,
  where,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-storage.js";
import { applyTheme, compressImageFile, setCachedSettings, showToast } from "./utilities.js";

const SETTINGS_DOC_REF = () => doc(db, "websiteSettings", "global");

async function uploadAssetWithFallback(file, storagePath, maxWidth = 1200) {
  const blob = await compressImageFile(file, maxWidth, 0.8);
  try {
    const objRef = ref(storage, storagePath);
    await uploadBytes(objRef, blob);
    return await getDownloadURL(objRef);
  } catch (err) {
    console.warn("Storage upload unavailable; falling back to compressed data URI.", err);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Could not encode image asset."));
      reader.readAsDataURL(blob);
    });
  }
}

export class SettingsController {
  constructor({ isAdmin = false, user, profile, settings = {} }) {
    this.isAdmin = isAdmin;
    this.user = user;
    this.profile = profile;
    this.settings = { ...settings };
  }

  async init() {
    if (this.isAdmin) {
      const snap = await getDoc(SETTINGS_DOC_REF());
      if (snap.exists()) this.settings = { ...this.settings, ...snap.data() };
      this.populateAdminForm();
      this.bindAdminEvents();
    } else {
      this.populateStudentForm();
      this.bindStudentEvents();
    }
  }

  populateAdminForm() {
    const s = this.settings;
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v ?? "";
    };
    const setChecked = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(v);
    };

    setVal("site-name", s.siteName || "ExamCraft Academy");
    setVal("site-description", s.siteDescription || "");
    setVal("site-contact", s.contactInfo || "");
    setVal("site-footer", s.footerText || "");
    setVal("login-title", s.loginTitle || "");
    setVal("login-description", s.loginDescription || "");
    setVal("login-overlay", s.loginOverlayColor || "");
    setVal("default-theme", s.defaultTheme || "blue");
    setVal("color-primary", s.themeColors?.primary || "#1d4ed8");
    setVal("color-secondary", s.themeColors?.secondary || "#0284c7");
    setVal("color-accent", s.themeColors?.accent || "#f97316");
    setVal("color-sidebar", s.themeColors?.sidebar || "#0f294a");
    setVal("card-appearance", s.cardAppearance || "elevated");
    setVal("default-test-duration", s.defaultTestSettings?.durationMinutes || 60);
    setVal("default-negative-marking", s.defaultTestSettings?.negativeMarks ?? 0.25);

    setChecked("reg-enabled", s.registrationEnabled !== false);
    setChecked("profile-edit-enabled", s.allowProfileEdit !== false);
    setChecked("leaderboard-enabled", s.leaderboardEnabled !== false);
    setChecked("mandatory-ebook-completion", Boolean(s.mandatoryEbookCompletion));
  }

  bindAdminEvents() {
    const previewColors = () => {
      applyTheme(document.getElementById("default-theme")?.value || "blue", {
        primary: document.getElementById("color-primary")?.value,
        secondary: document.getElementById("color-secondary")?.value,
        accent: document.getElementById("color-accent")?.value,
        sidebar: document.getElementById("color-sidebar")?.value
      });
    };

    ["default-theme", "color-primary", "color-secondary", "color-accent", "color-sidebar"].forEach((id) => {
      document.getElementById(id)?.addEventListener("change", previewColors);
    });

    document.getElementById("admin-settings-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await this.saveAdminSettings();
    });

    document.getElementById("broadcast-announcement-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await this.broadcastAnnouncement();
    });
  }

  async saveAdminSettings() {
    try {
      const logoFile = document.getElementById("upload-logo")?.files?.[0];
      const faviconFile = document.getElementById("upload-favicon")?.files?.[0];
      const wallpaperFile = document.getElementById("upload-wallpaper")?.files?.[0];
      const loginLogoFile = document.getElementById("upload-login-logo")?.files?.[0];

      const logoUrl = logoFile
        ? await uploadAssetWithFallback(logoFile, "branding/logo.jpg", 320)
        : (this.settings.logoUrl || "");
      const faviconUrl = faviconFile
        ? await uploadAssetWithFallback(faviconFile, "branding/favicon.jpg", 128)
        : (this.settings.faviconUrl || "");
      const loginWallpaperUrl = wallpaperFile
        ? await uploadAssetWithFallback(wallpaperFile, "branding/login-wallpaper.jpg", 1440)
        : (this.settings.loginWallpaperUrl || "");
      const loginLogoUrl = loginLogoFile
        ? await uploadAssetWithFallback(loginLogoFile, "branding/login-logo.jpg", 320)
        : (this.settings.loginLogoUrl || "");

      const themeColors = {
        primary: document.getElementById("color-primary")?.value || "#1d4ed8",
        secondary: document.getElementById("color-secondary")?.value || "#0284c7",
        accent: document.getElementById("color-accent")?.value || "#f97316",
        sidebar: document.getElementById("color-sidebar")?.value || "#0f294a"
      };

      const payload = {
        siteName: (document.getElementById("site-name")?.value || "ExamCraft Academy").trim(),
        siteDescription: (document.getElementById("site-description")?.value || "").trim(),
        contactInfo: (document.getElementById("site-contact")?.value || "").trim(),
        footerText: (document.getElementById("site-footer")?.value || "").trim(),
        loginTitle: (document.getElementById("login-title")?.value || "").trim(),
        loginDescription: (document.getElementById("login-description")?.value || "").trim(),
        loginOverlayColor: (document.getElementById("login-overlay")?.value || "").trim