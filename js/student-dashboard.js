import { db } from "./firebase-config.js";
import {
  collection,
  getDocs,
  getDoc,
  doc,
  query,
  where,
  orderBy,
  limit
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { escapeHTML, showToast } from "./utilities.js";

const chartRegistry = new Map();
const COLORS = ["#2563eb", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6"];

function renderChart(canvasId, config) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof Chart === "undefined") return;
  chartRegistry.get(canvasId)?.destroy();
  chartRegistry.set(canvasId, new Chart(canvas.getContext("2d"), config));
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

const dayKey = (d) => d.toISOString().slice(0, 10);
const safe = (p) => p.catch((err) => { console.warn(err); return { docs: [], empty: true, size: 0 }; });
const pct = (c, t) => (t > 0 ? Math.round((c / t) * 100) : 0);

export async function initStudentDashboard({ user, profile }) {
  try {
    const [attemptsSnap, practiceSnap, progressSnap, subjectsSnap, ebooksSnap, mcqsSnap, announcementsSnap, leaderboardSnap] =
      await Promise.all([
        safe(getDocs(query(collection(db, "testAttempts"), where("uid", "==", user.uid), orderBy("submittedAt", "desc"), limit(50)))),
        safe(getDocs(query(collection(db, "practiceAttempts"), where("uid", "==", user.uid), limit(50)))),
        safe(getDocs(query(collection(db, "readingProgress"), where("uid", "==", user.uid), limit(100)))),
        safe(getDocs(query(collection(db, "subjects"), limit(100)))),
        safe(getDocs(query(collection(db, "ebooks"), where("status", "==", "published"), limit(20)))),
        safe(getDocs(query(collection(db, "mcqs"), where("status", "==", "published"), limit(25)))),
        safe(getDocs(query(collection(db, "announcements"), where("status", "==", "published"), orderBy("createdAt", "desc"), limit(1)))),
        safe(getDocs(query(collection(db, "leaderboard"), orderBy("totalPoints", "desc"), limit(100))))
      ]);

    const attempts = attemptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const practice = practiceSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const progress = progressSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const subjectMap = new Map(subjectsSnap.docs.map((d) => [d.id, d.data().name || d.id]));
    const ebooks = ebooksSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const mcqs = mcqsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const banner = document.getElementById("announcement-banner");
    if (banner && !announcementsSnap.empty) {
      const ann = announcementsSnap.docs[0].data();
      banner.innerHTML = `<strong>${escapeHTML(ann.title || "Announcement")}:</strong> ${escapeHTML(ann.message || "")}`;
      banner.classList.remove("hidden");
    }

    // ---- KPIs (profile totals include untimed practice answers) ----
    const scores = attempts.map((a) => Number(a.score ?? 0));
    const avgScore = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : "0.0";
    const highScore = scores.length ? Math.max(...scores).toFixed(1) : "0.0";
    const testCorrect = attempts.reduce((s, a) => s + Number(a.correct || 0), 0);
    const testWrong = attempts.reduce((s, a) => s + Number(a.incorrect ?? a.wrong ?? 0), 0);
    const totalCorrect = Number(profile?.totalCorrect ?? testCorrect);
    const totalIncorrect = Number(profile?.totalIncorrect ?? testWrong);
    const totalSolved = totalCorrect + totalIncorrect;
    const practiceQs = Math.max(0, totalSolved - (testCorrect + testWrong));

    const ebooksDone = progress.filter((p) => p.status === "completed").length;
    const ebooksReading = progress.filter((p) => p.status === "reading").length;
    const rankIdx = leaderboardSnap.docs.findIndex((d) => d.id === user.uid);

    setText("stu-tests", attempts.length);
    setText("stu-practice", practiceQs);
    setText("stu-avg-score", avgScore);
    setText("stu-high-score", highScore);
    setText("stu-accuracy", `${pct(totalCorrect, totalSolved)}%`);
    setText("stu-solved", totalSolved);
    setText("stu-ci", `${totalCorrect} / ${totalIncorrect}`);
    setText("stu-ebooks", `${ebooksDone} / ${ebooksReading}`);
    setText("stu-rank", rankIdx >= 0 ? `#${rankIdx + 1}` : "—");

    // ---- Activity days & streak ----
    const activity = new Map();
    const bump = (ts, acc) => {
      const d = toDate(ts);
      if (!d) return;
      const k = dayKey(d);
      const row = activity.get(k) || { n: 0, acc: [] };
      row.n += 1;
      if (acc != null) row.acc.push(Number(acc));
      activity.set(k, row);
    };
    attempts.forEach((a) => bump(a.submittedAt, a.accuracy));
    practice.forEach((p) => bump(p.createdAt, p.accuracy));
    bump(profile?.lastPracticeAt);
    let streak = 0;
    for (let i = 0; i < 365; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      if (activity.has(dayKey(d))) streak++;
      else if (i > 0) break;
    }
    setText("study-streak-pill", `🔥 ${streak}d Streak`);

    // ---- Charts ----
    const last = (n) => [...Array(n)].map((_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (n - 1 - i));
      return dayKey(d);
    });
    const week = last(7);
    renderChart("chart-weekly", {
      type: "bar",
      data: {
        labels: week.map((d) => d.slice(5)),
        datasets: [{
          label: "Avg accuracy %",
          data: week.map((d) => {
            const a = activity.get(d)?.acc || [];
            return a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0;
          }),
          backgroundColor: COLORS[0]
        }]
      },
      options: { scales: { y: { beginAtZero: true, max: 100 } } }
    });

    const byMonth = new Map();
    attempts.forEach((a) => {
      const d = toDate(a.submittedAt);
      if (!d) return;
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const row = byMonth.get(k) || [];
      row.push(Number(a.score ?? 0));
      byMonth.set(k, row);
    });
    const months = [...byMonth.keys()].sort().slice(-6);
    renderChart("chart-monthly", {
      type: "line",
      data: { labels: months, datasets: [{ label: "Avg score", data: months.map((k) => Number((byMonth.get(k).reduce((x, y) => x + y, 0) / byMonth.get(k).length).toFixed(1))), borderColor: COLORS[1], tension: 0.3 }] }
    });

    const subj = new Map();
    const diff = new Map();
    const add = (map, key, c, t) => {
      const row = map.get(key) || { correct: 0, total: 0 };
      row.correct += Number(c || 0);
      row.total += Number(t || 0);
      map.set(key, row);
    };
    [...attempts, ...practice].forEach((a) => {
      Object.entries(a.subjectBreakdown || {}).forEach(([k, v]) => add(subj, k, v.correct, v.total));
      Object.entries(a.difficultyBreakdown || {}).forEach(([k, v]) => add(diff, k, v.correct, v.total));
    });
    const subjRows = [...subj.entries()].filter(([, v]) => v.total > 0);
    renderChart("chart-subject-acc", {
      type: "bar",
      data: { labels: subjRows.map(([k]) => subjectMap.get(k) || k), datasets: [{ label: "Accuracy %", data: subjRows.map(([, v]) => pct(v.correct, v.total)), backgroundColor: COLORS[2] }] },
      options: { scales: { y: { beginAtZero: true, max: 100 } } }
    });
    const diffOrder = ["easy", "easy-medium", "medium", "medium-hard", "hard"].filter((k) => diff.has(k));
    renderChart("chart-diff-perf", {
      type: "bar",
      data: { labels: diffOrder, datasets: [{ label: "Accuracy %", data: diffOrder.map((k) => pct(diff.get(k).correct, diff.get(k).total)), backgroundColor: COLORS[3] }] },
      options: { scales: { y: { beginAtZero: true, max: 100 } } }
    });

    const history = [...attempts].reverse();
    renderChart("chart-score-history", {
      type: "line",
      data: { labels: history.map((_, i) => `#${i + 1}`), datasets: [{ label: "Score", data: history.map((a) => Number(a.score ?? 0)), borderColor: COLORS[5], tension: 0.3 }] }
    });
    const days14 = last(14);
    renderChart("chart-study-activity", {
      type: "bar",
      data: { labels: days14.map((d) => d.slice(5)), datasets: [{ label: "Sessions", data: days14.map((d) => activity.get(d)?.n || 0), backgroundColor: COLORS[4] }] }
    });

    // ---- Weak topics, recommendations, daily challenge ----
    const weak = subjRows
      .map(([k, v]) => ({ name: subjectMap.get(k) || k, id: k, acc: pct(v.correct, v.total), total: v.total }))
      .sort((a, b) => a.acc - b.acc)
      .slice(0, 4);
    const weakEl = document.getElementById("weak-topics-list");
    if (weakEl) {
      weakEl.innerHTML = weak.length
        ? weak.map((w) => `<div class="form-row between"><span>${escapeHTML(w.name)}</span><a class="link" href="./practice.html?mode=subject&subjectId=${encodeURIComponent(w.id)}">${w.acc}% • Practice</a></div>`).join("")
        : `<p class="text-muted">Complete a mock test to see your weak areas.</p>`;
    }

    const doneIds = new Set(progress.filter((p) => p.status === "completed").map((p) => p.ebookId));
    const recs = ebooks.filter((b) => !doneIds.has(b.id)).slice(0, 4);
    const recEl = document.getElementById("recommended-study-list");
    if (recEl) {
      recEl.innerHTML = recs.length
        ? recs.map((b) => `<div class="form-row between"><span>${escapeHTML(b.title || "E-book")}</span><a class="link" href="./reader.html?ebookId=${encodeURIComponent(b.id)}">Read</a></div>`).join("")
        : `<p class="text-muted">You are all caught up. Try a <a class="link" href="./mock-tests.html">mock test</a>.</p>`;
    }

    const box = document.getElementById("daily-challenge-box");
    if (box && mcqs.length) {
      const q = mcqs[new Date().getDate() % mcqs.length];
      const o = Array.isArray(q.options) ? { A: q.options[0], B: q.options[1], C: q.options[2], D: q.options[3] } : (q.options || {});
      box.innerHTML = `
        <p class="question-text">${escapeHTML(q.question || "")}</p>
        <div class="options-list mt-4">
          ${["A", "B", "C", "D"].map((k) => `<button type="button" class="option-card" data-k="${k}"><strong>${k}.</strong> <span>${escapeHTML(o[k] || "")}</span></button>`).join("")}
        </div>
        <p id="daily-result" class="text-muted mt-4"></p>`;
      box.querySelectorAll(".option-card").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const snap = await getDoc(doc(db, "mcqSolutions", q.id)).catch(() => null);
          const correct = snap?.exists() ? snap.data().correctAnswer : null;
          box.querySelectorAll(".option-card").forEach((b) => {
            b.disabled = true;
            if (b.dataset.k === correct) b.classList.add("status-active");
            else if (b === btn) b.classList.add("status-inactive");
          });
          document.getElementById("daily-result").textContent = correct
            ? (btn.dataset.k === correct ? "Correct!" : `Not quite. The answer is ${correct}.`)
            : "Answer unavailable for this question.";
        });
      });
    } else if (box) {
      box.innerHTML = `<p class="text-muted">No questions published yet.</p>`;
    }
  } catch (err) {
    console.error(err);
    showToast("Could not load your dashboard.", "error");
  }
}
