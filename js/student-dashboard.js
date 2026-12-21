import { db } from "./firebase-config.js";
import {
  collection,
  getDocs,
  query,
  where,
  orderBy,
  limit
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { escapeHTML, showToast } from "./utilities.js";

const chartRegistry = new Map();

function renderChart(canvasId, config) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof Chart === "undefined") return;
  const existing = chartRegistry.get(canvasId);
  if (existing) existing.destroy();
  const instance = new Chart(canvas.getContext("2d"), config);
  chartRegistry.set(canvasId, instance);
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = String(value);
}

function toDate(ts) {
  if (!ts) return null;
  if (typeof ts.toDate === "function") return ts.toDate();
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function initStudentDashboard({ user, profile }) {
  try {
    const [
      attemptsSnap,
      practiceSnap,
      progressSnap,
      subjectsSnap,
      ebooksSnap,
      mcqsSnap,
      announcementsSnap,
      leaderboardSnap
    ] = await Promise.all([
      getDocs(query(collection(db, "testAttempts"), where("uid", "==", user.uid), orderBy("submittedAt", "desc"), limit(50))),
      getDocs(query(collection(db, "practiceAttempts"), where("uid", "==", user.uid), limit(50))),
      getDocs(query(collection(db, "readingProgress"), where("uid", "==", user.uid), limit(100))),
      getDocs(query(collection(db, "subjects"), limit(100))),
      getDocs(query(collection(db, "ebooks"), where("status", "==", "published"), limit(20))),
      getDocs(query(collection(db, "mcqs"), where("status", "==", "published"), limit(25))),
      getDocs(query(collection(db, "announcements"), orderBy("createdAt", "desc"), limit(1))),
      getDocs(query(collection(db, "users"), where("role", "==", "student"), orderBy("totalPoints", "desc"), limit(100)))
    ]);

    const attempts = attemptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const practice = practiceSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const progress = progressSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const subjects = subjectsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const subjectMap = new Map(subjects.map((s) => [s.id, s.name || s.id]));
    const ebooks = ebooksSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const mcqs = mcqsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    // Announcement banner
    const banner = document.getElementById("announcement-banner");
    if (banner && !announcementsSnap.empty) {
      const ann = announcementsSnap.docs[0].data();
      banner.innerHTML = `<strong>${escapeHTML(ann.title || "Announcement")}:</strong> ${escapeHTML(ann.message || "")}`;
      banner.classList.remove("hidden");
    }

    // KPIs
    const scores = attempts.map((a) => Number(a.score ?? 0));
    const avgScore = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : "0.0";
    const highScore = scores.length ? Math.max(...scores).toFixed(1) : "0.0";

    const totalCorrect = attempts.reduce((s, a) => s + Number(a.correct || 0), 0)
      + practice.reduce((s, p) => s + Number(p.correct || 0), 0);
    const totalIncorrect = attempts.reduce((s, a) => s + Number(a.incorrect || 0), 0)
      + practice.reduce((s, p) => s + Number(p.incorrect || 0), 0);
    const totalSolved = totalCorrect + totalIncorrect;
    const accuracy = totalSolved > 0 ? ((totalCorrect / totalSolved) * 100).toFixed(1) : "0.0";

    const ebooksDone = progress.filter((p) => p.status === "completed").length;