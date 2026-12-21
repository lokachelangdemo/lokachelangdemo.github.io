import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import {
  getFirestore,
  enableIndexedDbPersistence
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-storage.js";

export const firebaseConfig = {
  apiKey: "AIzaSyAyBFnxao7vTRoQhqRsGxIYUuDO8RhxEWg",
  authDomain: "lo-kachelang.firebaseapp.com",
  projectId: "lo-kachelang",
  storageBucket: "lo-kachelang.firebasestorage.app",
  messagingSenderId: "601609226207",
  appId: "1:601609226207:web:858e9248ca135acf2d666a",
  measurementId: "G-G83F4JFL3K"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);

// Offline persistence (best-effort on Spark multi-tab)
enableIndexedDbPersistence(db).catch(() => {});

export async function applyAuthPersistence(remember = true) {
  await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
}

// GitHub Pages safe relative base resolver
export function getBasePath() {
  const parts = window.location.pathname.split("/").filter(Boolean);
  const markers = ["admin", "student"];
  const idx = parts.findIndex((p) => markers.includes(p));
  if (idx === -1) {
    // Root or /repo-name/index.html
    if (window.location.pathname.endsWith("/")) return "./";
    return "./";
  }
  const depth = parts.length - idx;
  return "../".repeat(depth);
}
