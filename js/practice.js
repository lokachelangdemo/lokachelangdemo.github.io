import { db, auth } from "./firebase-config.js";
import {
  collection,
  getDocs,
  getDoc,
  doc,
  addDoc,
  query,
  where,
  limit,
  serverTimestamp,
  increment,
  setDoc
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { escapeHTML, formatDuration, showToast } from "./utilities.js";

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export class PracticeSessionController {
  constructor() {
    this.questions = [];
    this.currentIndex = 0;
    this.answers = {};
    this.bookmarkedIds = new Set();
    this.previouslyAttemptedIds = new Set();
    this.incorrectIds = new Set();
    this.remainingSec = 0;
    this.elapsedSec = 0;
    this.timerId = null;
    this.config = {};
  }

  async init() {
    const uid = auth.currentUser?.uid;
    if (!uid) return;

    const params = new URLSearchParams(window.location.search);
    const initialMode = params.get("mode") || "all";
    const initialDiff = params.get("difficulty") || "";
    const initialEbookId = params.get("ebookId") || "";
    const initialSubjectId = params.get("subjectId") || "";
    const initialCategoryId = params.get("categoryId") || "";

    const [subjSnap, catSnap, ebookSnap, prevPracticeSnap, prevExamSnap, bmSnap] = await Promise.all([
      getDocs(query(collection(db, "subjects"), limit(100))),
      getDocs(query(collection(db, "categories"), limit(200))),
      getDocs(query(collection(db, "ebooks"), where("status", "==", "published"), limit(100))),
      getDocs(query(collection(db, "practiceAttempts"), where("uid", "==", uid), limit(50))),
      getDocs(query(collection(db, "testAttempts"), where("uid", "==", uid), limit(50))),
      getDocs(query(collection(db, "bookmarks"), where("uid", "==", uid), limit(200)))
    ]);

    this.populateSelect("practice-subject", subjSnap.docs, initialSubjectId);
    this.populateSelect("practice-category", catSnap.docs, initialCategoryId);
    this.populateSelect("practice-ebook", ebookSnap.docs, initialEbookId, "title");

    const modeSelect = document.getElementById("practice-mode");
    const diffSelect = document.getElementById("practice-difficulty");
    if (modeSelect) modeSelect.value = initialMode;
    if (diffSelect && initialDiff) diffSelect.value = initialDiff;

    bmSnap.forEach((d) => {
      const mId = d.data().mcqId;
      if (mId) this.bookmarkedIds.add(mId);
    });

    prevPracticeSnap.forEach((d) => {
      const data = d.data();
      (data.attemptedIds || []).forEach((id) => this.previouslyAttemptedIds.add(id));
      (data.incorrectIds || []).forEach((id) => this.incorrectIds.add(id));
    });

    prevExamSnap.forEach((d) => {
      const ans = d.data().answers || {};
      Object.keys(ans).forEach((id) => this.previouslyAttemptedIds.add(id));
    });

    document.getElementById("start-practice-session-btn")?.addEventListener("click", () => this.startSession());
    document.getElementById("submit-practice-btn")?.addEventListener("click", () => this.submitSession());

    if (initialMode === "ebook" && initialEbookId) {
      await this.startSession();
    }
  }

  populateSelect(elId, docs, selectedValue, labelField = "name") {
    const sel = document.getElementById(elId);
    if (!sel) return;
    const opts = docs.map((d) => `<option value="${escapeHTML(d.id)}">${escapeHTML(d.data()[labelField] || d.id)}</option>`);
    sel.insertAdjacentHTML("beforeend", opts.join(""));
    if (selectedValue) sel.value = selectedValue;
  }

  async startSession() {
    const mode = document.getElementById("practice-mode")?.value || "all";
    const subjectId = document.getElementById("practice-subject")?.value || "";
    const categoryId = document.getElementById("practice-category")?.value || "";
    const ebookId = document.getElementById("practice-ebook")?.value || "";
    const difficulty = document.getElementById("practice-difficulty")?.value || "";
    const count = Math.min(100, Math.max(1, Number(document.getElementById("practice-count")?.value || 25)));
    const durationMin = Math.max(1, Number(document.getElementById("practice-duration")?.value || 30));
    const randomize = Boolean(document.getElementById("practice-random")?.checked ?? true);
    const excludeAttempted = Boolean(document.getElementById("practice-exclude-attempted")?.checked ?? false);
    const onlyUnattempted = Boolean(document.getElementById("practice-only-unattempted")?.checked ?? false);

    const constraints = [where("status", "==", "published")];
    if (mode === "subject" && subjectId) constraints.push(where("subjectId", "==", subjectId));
    if (mode === "category" && categoryId) constraints.push(where("categoryId", "==", categoryId));
    if (mode === "ebook" && ebookId) constraints.push(where("ebookId", "==", ebookId));
    if (difficulty) constraints.push(where("difficulty", "==", difficulty));
    constraints.push(limit(200));

    const snap = await getDocs(query(collection(db, "mcqs"), ...constraints));
    let pool = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

    if (mode === "incorrect") pool = pool.filter((q) => this.incorrectIds.has(q.id));
    if (mode === "bookmarked") pool = pool.filter((q) => this.bookmarkedIds.has(q.id));
    if (mode === "attempted") pool = pool.filter((q) => this.previouslyAttemptedIds.has(q.id));
    if (onlyUnattempted || excludeAttempted) {
      pool = pool.filter((q) => !this.previouslyAttemptedIds.has(q.id));
    }

    if (!pool.length) {
      showToast("No MCQs match those practice filters.", "warning");
      return;
    }

    this.questions = (randomize ? shuffleArray(pool) : pool).slice(0, count);
    this.currentIndex = 0;
    this.answers = {};
    this.elapsedSec = 0;
    this.remainingSec = durationMin * 60;
    this.config = { mode, subjectId, categoryId, ebookId, difficulty, durationMin };

    document.getElementById("practice-setup-panel")?.classList.add("hidden");
    document.getElementById("practice-summary-panel")?.classList.add("hidden");
    document.getElementById("practice-arena-panel")?.classList.remove("hidden");

    this.startTimer();
    this.renderQuestion();
  }

  startTimer() {
    clearInterval(this.timerId);
    const timerEl = document.getElementById("practice-timer");
    this.timerId = setInterval(() => {
      this.elapsedSec += 1;
      this.remainingSec = Math.max(0, this.remainingSec - 1);
      if (timerEl) timerEl.textContent = formatDuration(this.remainingSec);
      if (this.remainingSec <= 0) {
        clearInterval(this.timerId);
        this.submitSession(true);
      }
    }, 1000);
  }

  renderQuestion() {
    const q = this.questions[this.currentIndex];
    if (!q) return;

    const qNumEl = document.getElementById("practice-q-number");
    const qTextEl = document.getElementById("practice-q-text");
    const optsEl = document.getElementById("practice-options");

    if (qNumEl) qNumEl.textContent = `Question ${this.currentIndex + 1} of ${this.questions.length} (${q.difficulty || "medium"})`;
    if (qTextEl) qTextEl.textContent = q.question || "";

    const selected = this.answers[q.id];
    if (optsEl) {
      optsEl.innerHTML = ["A", "B", "C", "D"].map((key) => `
        <label class="option-card ${selected === key ? "selected" : ""}">
          <input type="radio" name="practice-opt" value="${key}" ${selected === key ? "checked" : ""} />
          <span><strong>${key}.</strong> ${escapeHTML(q.options?.[key] || "")}</span>
        </label>
      `).join("");

      optsEl.querySelectorAll('input[name="practice-opt"]').forEach((input) => {
        input.addEventListener("change", (e) => {
          this.answers[q.id] = e.target.value;
          this.renderQuestion();
        });
      });
    }

    document.getElementById("practice-prev-btn")?.setAttribute("disabled", this.currentIndex === 0 ? "true" : "");
    document.getElementById("practice-prev-btn").onclick = () => {
      if (this.currentIndex > 0) { this.currentIndex--; this.renderQuestion(); }
    };
    document.getElementById("practice-next-btn").onclick = () => {
      if (this.currentIndex < this.questions.length - 1) { this.currentIndex++; this.renderQuestion(); }
    };
  }

  async submitSession(autoSubmitted = false) {
    clearInterval(this.timerId);
    const uid = auth.currentUser?.uid;
    if (!uid || !this.questions.length) return;

    let correct = 0;
    let incorrect = 0;
    let unattempted = 0;
    let marksEarned = 0;
    const attemptedIds = [];
    const incorrectIds = [];
    const subjectBreakdown = {};
    const difficultyBreakdown = {};
    const reviewRows = [];

    for (const q of this.questions) {
      const chosen = this.answers[q.id] || null;
      const solSnap = await getDoc(doc(db, "mcqSolutions", q.id));
      const sol = solSnap.exists() ? solSnap.data() : { correctAnswer: null, explanation: "" };
      const qMarks = Number(q.marks ?? 1);
      const qNeg = Number(q.negativeMarks ?? 0);

      const sKey = q.subjectId || "general";
      const dKey = q.difficulty || "medium";
      subjectBreakdown[sKey] = subjectBreakdown[sKey] || { correct: 0, total: 0 };
      difficultyBreakdown[dKey] = difficultyBreakdown[dKey] || { correct: 0, total: 0 };
      subjectBreakdown[sKey].total += 1;
      difficultyBreakdown[dKey].total += 1;

      let status = "unattempted";
      if (!chosen) {
        unattempted += 1;
      } else {
        attemptedIds.push(q.id);
        if (sol.correctAnswer && chosen === sol.correctAnswer) {
          correct += 1;
          marksEarned += qMarks;
          subjectBreakdown[sKey].correct += 1;
          difficultyBreakdown[dKey].correct += 1;
          status = "correct";
        } else {
          incorrect += 1;
          marksEarned -= qNeg;
          incorrectIds.push(q.id);
          status = "incorrect";
        }
      }
      reviewRows.push({ q, chosen, correctAnswer: sol.correctAnswer, explanation: sol.explanation || "", status });
    }

    const total = this.questions.length;
    const attemptedTotal = correct + incorrect;
    const accuracy = attemptedTotal > 0 ? Number(((correct / attemptedTotal) * 100).toFixed(1)) : 0;

    const payload = {
      uid,
      ...this.config,
      totalQuestions: total,
      correct,
      incorrect,
      unattempted,
      marksEarned: Number(marksEarned.toFixed(2)),
      accuracy,
      timeTakenSec: this.elapsedSec,
      autoSubmitted,
      attemptedIds,
      incorrectIds,
      subjectBreakdown,
      difficultyBreakdown,
      createdAt: serverTimestamp()
    };

    await addDoc(collection(db, "practiceAttempts"), payload);
    await setDoc(
      doc(db, "users", uid),
      {
        totalPractice: increment(1),
        totalCorrect: increment(correct),
        totalIncorrect: increment(incorrect),
        totalAttemptedQuestions: increment(attemptedTotal),
        lastPracticeAt: serverTimestamp()
      },
      { merge: true }
    ).catch(() => {});

    this.renderSummary({ ...payload, reviewRows });
  }

  renderSummary({ totalQuestions, correct, incorrect, unattempted, marksEarned, accuracy, timeTakenSec, reviewRows }) {
    document.getElementById("practice-arena-panel")?.classList.add("hidden");
    const summaryEl = document.getElementById("practice-summary-panel");
    if (!summaryEl) return;

    const feedback = accuracy >= 80
      ? "Strong accuracy — ready for timed mock tests."
      : accuracy >= 50
        ? "Solid base — review incorrect explanations and retry weak difficulty tiers."
        : "Focus on the linked e-book chapters before attempting another timed set.";

    summaryEl.innerHTML = `
      <div class="card">
        <h3>Practice Summary</h3>
        <p class="text-muted">${escapeHTML(feedback)}</p>
        <div class="kpi-grid mt-4">
          <div class="kpi-card"><span>Total</span><strong>${totalQuestions}</strong></div>
          <div class="kpi-card"><span>Correct</span><strong>${correct}</strong></div>
          <div class="kpi-card"><span>Incorrect</span><strong>${incorrect}</strong></div>
          <div class="kpi-card"><span>Unattempted</span><strong>${unattempted}</strong></div>
          <div class="kpi-card"><span>Marks</span><strong>${marksEarned}</strong></div>
          <div class="kpi-card"><span>Accuracy</span><strong>${accuracy}%</strong></div>
          <div class="kpi-card"><span>Time Taken</span><strong>${formatDuration(timeTakenSec)}</strong></div>
        </div>
        <div class="header-actions mt-4">
          <button type="button" id="retry-practice-btn" class="btn btn-primary">Retry Questions</button>
          <button type="button" id="new-practice-btn" class="btn btn-secondary">Change Filters</button>
        </div>
        <div class="mt-6">
          ${reviewRows.map((row, idx) => `
            <div class="review-item ${row.status}">
              <strong>Q${idx + 1}. ${escapeHTML(row.q.question || "")}</strong>
              <div>Your Answer: <strong>${escapeHTML(row.chosen || "None")}</strong> | Correct: <strong>${escapeHTML(row.correctAnswer || "N/A")}</strong></div>
              ${row.explanation ? `<p class="text-muted mt-2">${escapeHTML(row.explanation)}</p>` : ""}
            </div>
          `).join("")}
        </div>
      </div>
    `;
    summaryEl.classList.remove("hidden");

    document.getElementById("retry-practice-btn")?.addEventListener("click", () => {
      this.currentIndex = 0;
      this.answers = {};
      this.elapsedSec = 0;
      this.remainingSec = (this.config.durationMin || 30) * 60;
      summaryEl.classList.add("hidden");
      document.getElementById("practice-arena-panel")?.classList.remove("hidden");
      this.startTimer();
      this.renderQuestion();
    });

    document.getElementById("new-practice-btn")?.addEventListener("click", () => {
      summaryEl.classList.add("hidden");
      document.getElementById("practice-setup-panel")?.classList.remove("hidden");
    });
  }
}