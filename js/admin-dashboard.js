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
  chartRegistry.get(canvasId)?.destroy();
  chartRegistry.set(canvasId, new Chart(canvas.getContext("2d"), config));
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
  el.innerHTML = items.length
    ? items.map((row) => `<li>${row}</li>`).join("")
    : `<li class="text-muted">${escapeHTML(emptyText)}</li>`;
}

const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
const COLORS = ["#2563eb", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6"];

export async function initAdminDashboard() {
  try {
    const [
      totalStudentsCount, activeStudentsCount, subjectsCount, categoriesCount,
      ebooksCount, mcqsCount, mockTestsCount, attemptsCount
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

    const [studentsSnap, subjectsSnap, ebooksSnap, mcqsSnap, attemptsSnap] = await Promise.all([
      getDocs(query(collection(db, "users"), where("role", "==", "student"), orderBy("createdAt", "desc"), limit(200))),
      getDocs(query(collection(db, "subjects"), limit(100))),
      getDocs(query(collection(db, "ebooks"), orderBy("createdAt", "desc"), limit(50))),
      getDocs(query(collection(db, "mcqs"), orderBy("createdAt", "desc"), limit(300))),
      getDocs(query(collection(db, "testAttempts"), orderBy("submittedAt", "desc"), limit(250)))
    ]);

    const students = studentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const subjects = subjectsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const subjectName = new Map(subjects.map((s) => [s.id, s.name || s.id]));
    const studentName = new Map(students.map((s) => [s.id, s.name || s.displayName || s.email || s.id]));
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

    // 1. Registration growth (cumulative, last 6 months)
    const regByMonth = new Map();
    students.forEach((s) => {
      const k = monthKey(toDate(s.createdAt));
      regByMonth.set(k, (regByMonth.get(k) || 0) + 1);
    });
    const regLabels = [...regByMonth.keys()].sort().slice(-6);
    let running = 0;
    const regSeries = regLabels.map((k) => (running += regByMonth.get(k)));
    renderChart("chart-reg-growth", {
      type: "line",
      data: { labels: regLabels, datasets: [{ label: "Students", data: regSeries, borderColor: COLORS[0], tension: 0.3 }] }
    });

    // 2 & 3. Monthly participation + average marks over time
    const byMonth = new Map();
    attempts.forEach((a) => {
      const k = monthKey(toDate(a.submittedAt));
      const row = byMonth.get(k) || { n: 0, pct: [] };
      row.n += 1;
      row.pct.push(Number(a.percentage ?? a.accuracy ?? 0));
      byMonth.set(k, row);
    });
    const testMonths = [...byMonth.keys()].sort().slice(-6);
    renderChart("chart-monthly-tests", {
      type: "bar",
      data: { labels: testMonths, datasets: [{ label: "Tests", data: testMonths.map((k) => byMonth.get(k).n), backgroundColor: COLORS[1] }] }
    });
    renderChart("chart-avg-marks", {
      type: "line",
      data: { labels: testMonths, datasets: [{ label: "Avg %", data: testMonths.map((k) => Number(avg(byMonth.get(k).pct).toFixed(1))), borderColor: COLORS[2], tension: 0.3 }] }
    });

    // 4. Subject-wise performance (from attempt breakdowns)
    const subj = new Map();
    attempts.forEach((a) => {
      Object.entries(a.subjectBreakdown || {}).forEach(([id, v]) => {
        const row = subj.get(id) || { correct: 0, total: 0 };
        row.correct += Number(v.correct || 0);
        row.total += Number(v.total || 0);
        subj.set(id, row);
      });
    });
    const subjRows = [...subj.entries()].filter(([, v]) => v.total > 0);
    renderChart("chart-subject-perf", {
      type: "bar",
      data: {
        labels: subjRows.map(([id]) => subjectName.get(id) || id),
        datasets: [{ label: "Accuracy %", data: subjRows.map(([, v]) => Math.round((v.correct / v.total) * 100)), backgroundColor: COLORS[3] }]
      },
      options: { scales: { y: { max: 100, beginAtZero: true } } }
    });

    // 5. Most popular subjects (by questions attempted)
    const popular = [...subj.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 6);
    renderChart("chart-popular-subjects", {
      type: "doughnut",
      data: {
        labels: popular.map(([id]) => subjectName.get(id) || id),
        datasets: [{ data: popular.map(([, v]) => v.total), backgroundColor: COLORS }]
      }
    });

    // 6. Student activity (tests per day, last 14 days)
    const days = [...Array(14)].map((_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (13 - i));
      return d.toISOString().slice(0, 10);
    });
    const perDay = new Map(days.map((d) => [d, 0]));
    attempts.forEach((a) => {
      const d = toDate(a.submittedAt);
      const k = d ? d.toISOString().slice(0, 10) : "";
      if (perDay.has(k)) perDay.set(k, perDay.get(k) + 1);
    });
    renderChart("chart-activity", {
      type: "bar",
      data: { labels: days.map((d) => d.slice(5)), datasets: [{ label: "Tests submitted", data: days.map((d) => perDay.get(d)), backgroundColor: COLORS[5] }] }
    });

    // 7. Question difficulty split
    const diffOrder = ["easy", "easy-medium", "medium", "medium-hard", "hard"];
    const diffCount = new Map(diffOrder.map((d) => [d, 0]));
    mcqs.forEach((m) => {
      const k = diffOrder.includes(m.difficulty) ? m.difficulty : "medium";
      diffCount.set(k, diffCount.get(k) + 1);
    });
    renderChart("chart-difficulty", {
      type: "pie",
      data: { labels: diffOrder, datasets: [{ data: diffOrder.map((d) => diffCount.get(d)), backgroundColor: COLORS }] }
    });

    // Recent activity lists
    const fmt = (ts) => { const d = toDate(ts); return d ? d.toLocaleDateString() : "—"; };
    renderList("recent-students", students.slice(0, 6).map((s) => `<strong>${escapeHTML(s.name || s.displayName || s.email || "Student")}</strong> <span class="text-muted">${escapeHTML(fmt(s.createdAt))}</span>`));
    renderList("recent-mcqs", mcqs.slice(0, 6).map((m) => escapeHTML((m.question || "").slice(0, 70))));
    renderList("recent-ebooks", ebooks.slice(0, 6).map((b) => `${escapeHTML(b.title || "E-book")} <span class="text-muted">${escapeHTML(b.status || "")}</span>`));
    renderList("recent-attempts", attempts.slice(0, 6).map((a) => `${escapeHTML(studentName.get(a.uid) || "Student")} — <strong>${Number(a.score ?? 0).toFixed(1)}</strong> <span class="text-muted">${escapeHTML(fmt(a.submittedAt))}</span>`));

    const best = new Map();
    attempts.forEach((a) => {
      const s = Number(a.score ?? 0);
      if (!best.has(a.uid) || s > best.get(a.uid)) best.set(a.uid, s);
    });
    renderList("top-performers", [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([uid, s]) => `${escapeHTML(studentName.get(uid) || "Student")} — <strong>${s.toFixed(1)}</strong>`));

    document.getElementById("export-summary-xlsx")?.addEventListener("click", () => {
      if (typeof XLSX === "undefined") return showToast("Spreadsheet library not loaded.", "error");
      const rows = [
        ["Metric", "Value"],
        ["Total students", kpis.totalStudents], ["Active students", kpis.activeStudents],
        ["Subjects", kpis.subjects], ["Categories", kpis.categories], ["E-books", kpis.ebooks],
        ["MCQs", kpis.mcqs], ["Mock tests", kpis.mockTests], ["Tests attempted", kpis.attempts],
        ["Average performance", kpis.avgPerformance]
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Summary");
      XLSX.writeFile(wb, "examcraft_summary.xlsx");
    });
  } catch (err) {
    console.error(err);
    showToast("Could not load dashboard statistics.", "error");
  }
}
