import { db } from "./firebase-config.js";
import {
  collection,
  getDocs,
  getCountFromServer,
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

function toDate(ts) {
  if (!ts) return null;
  if (typeof ts.toDate === "function") return ts.toDate();
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}

function monthKey(date) {
  if (!date) return "Unknown";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = String(val);
}

function renderList(id, items, emptyText = "No recent records.") {
  const el = document.getElementById(id);
  if (!el) return;
  if (!items.length) {
    el.innerHTML = `<li class="text-muted">${escapeHTML(emptyText)}</li>`;
    return;
  }
  el.innerHTML = items.map((row) => `<li>${row}</li>`).join("");
}

export async function initAdminDashboard() {
  try {
    const [
      totalStudentsCount,
      activeStudentsCount,
      subjectsCount,
      categoriesCount,
      ebooksCount,
      mcqsCount,
      mockTestsCount,
      attemptsCount
    ] = await Promise.all([
      getCountFromServer(query(collection(db, "users"), where("role", "==", "student"))),
      getCountFromServer(query(collection(db, "users"), where("role", "==", "student"), where("status", "==", "active"))),
      getCountFromServer(collection(db, "subjects")),
      getCountFromServer(collection(db, "categories")),
      getCountFromServer(collection(db, "ebooks")),
      getCountFromServer(collection(db, "mcqs")),
      getCountFromServer(collection(db, "mockTests")),
      getCountFromServer(collection(db, "testAttempts"))
    ]);

    const [
      studentsSnap,
      subjectsSnap,
      ebooksSnap,
      mcqsSnap,
      attemptsSnap,
      notifSnap
    ] = await Promise.all([
      getDocs(query(collection(db, "users"), where("role", "==", "student"), orderBy("createdAt", "desc"), limit(200))),
      getDocs(query(collection(db, "subjects"), limit(100))),
      getDocs(query(collection(db, "ebooks"), orderBy("createdAt", "desc"), limit(50))),
      getDocs(query(collection(db, "mcqs"), orderBy("createdAt", "desc"), limit(300))),
      getDocs(query(collection(db, "testAttempts"), orderBy("submittedAt", "desc"), limit(250))),
      getDocs(query(collection(db, "notifications"), where("targetRole", "==", "admin"), limit(25)))
    ]);

    const students = studentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const subjects = subjectsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const subjectNameById = new Map(subjects.map((s) => [s.id, s.name || s.id]));
    const studentNameById = new Map(students.map((s) => [s.id, s.name || s.email || s.id]));
    const ebooks = ebooksSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const mcqs = mcqsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const attempts = attemptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const completedCount = attempts.filter((a) => a.submittedAt != null).length;
    const avgPerf = attempts.length
      ? (attempts.reduce((acc, a) => acc + Number(a.percentage ?? a.accuracy ?? 0), 0) / attempts.length).toFixed(1)
      : "0.0";

    const kpis = {
      totalStudents: totalStudentsCount.data().count,
      activeStudents: activeStudentsCount.data().count,
      subjects: subjectsCount.data().count,
      categories: categoriesCount.data().count,
      ebooks: ebooksCount.data().count,
      mcqs: mcqsCount.data().count,
      mockTests: mockTestsCount.data().count,
      attempts: attemptsCount.data().count,
      completed: completedCount,
      avgPerformance: `${avgPerf}%`
    };

    setText("kpi-total-students", kpis.totalStudents);
    setText("kpi-active-students", kpis.activeStudents);
    setText("kpi-subjects", kpis.subjects);
    setText("kpi-categories", kpis.categories);
    setText("kpi-ebooks", kpis.ebooks);
    setText("kpi-mcqs", kpis.mcqs);
    setText("kpi-mock-tests", kpis.mockTests);
    setText("kpi-attempts", kpis.attempts);
    setText("kpi-completed", kpis.completed);
    setText("kpi-avg-perf", kpis.avgPerformance);
    setText("notif-count", notifSnap.size);

    // 1. Student registration growth (by month)
    const regByMonth = new Map();
    students.forEach((s) => {
      const k = monthKey(toDate(s.createdAt));
      regByMonth.set(k, (regByMonth.get(k) || 0) + 1);
    });
    const regLabels = [...regByMonth.keys()].sort().slice(-6);
    let runningReg = 0;
    const regSeries = regLabels.map((k) => (runningReg += reg