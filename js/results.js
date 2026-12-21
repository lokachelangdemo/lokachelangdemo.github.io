import { db, auth } from "./firebase-config.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  documentId
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { escapeHTML, formatDuration, showToast } from "./utilities.js";

function computeAccuracy(correct = 0, total = 0) {
  return total > 0 ? Number(((Number(correct) / Number(total)) * 100).toFixed(1)) : 0;
}

function toDateLabel(ts) {
  if (!ts) return "—";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
}

export class ResultsController {
  constructor({ isAdmin = false } = {}) {
    this.isAdmin = isAdmin;
    this.subjectMap = new Map();
    this.categoryMap = new Map();
    this.examMap = new Map();
    this.userMap = new Map();
    this.attempts = [];
    this.activeAttempt = null;
  }

  async init() {
    const uid = auth.currentUser?.uid;
    if (!uid) return;

    const [subjSnap, catSnap, examSnap] = await Promise.all([
      getDocs(query(collection(db, "subjects"), limit(200))),
      getDocs(query(collection(db, "categories"), limit(400))),
      getDocs(query(collection(db, "mockTests"), limit(200)))
    ]);

    subjSnap.forEach((d) => this.subjectMap.set(d.id, d.data().name || d.id));
    catSnap.forEach((d) => this.categoryMap.set(d.id, d.data().name || d.id));
    examSnap.forEach((d) => this.examMap.set(d.id, d.data().title || d.id));

    const targetUid = new URLSearchParams(window.location.search).get("uid");
    const attemptsQuery = this.isAdmin
      ? targetUid
        ? query(collection(db, "testAttempts"), where("uid", "==", targetUid), orderBy("submittedAt", "desc"), limit(100))
        : query(collection(db, "testAttempts"), orderBy("submittedAt", "desc"), limit(100))
      : query(collection(db, "testAttempts"), where("uid", "==", uid), orderBy("submittedAt", "desc"), limit(50));

    const attemptsSnap = await getDocs(attemptsQuery);
    this.attempts = attemptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    if (this.isAdmin && this.attempts.length) {
      const uids = [...new Set(this.attempts.map((a) => a.uid).filter(Boolean))];
      for (let i = 0; i < uids.length; i += 30) {
        const chunk = uids.slice(i, i + 30);
        const uSnap = await getDocs(query(collection(db, "users"), where(documentId(), "in", chunk)));
        uSnap.forEach((d) => this.userMap.set(d.id, d.data().name || d.data().email || d.id));
      }
    }

    this.renderAttemptsList();

    const requestedId = new URLSearchParams(window.location.search).get("attemptId");
    const initial = this.attempts.find((a) => a.id === requestedId) || this.attempts[0] || null;
    if (initial) {
      await this.selectAttempt(initial.id);
    } else {
      this.renderEmptyState();
    }

    document.getElementById("print-report-btn")?.addEventListener("click", () => this.printReport());
    document.getElementById("result-filter-exam")?.addEventListener("change", (e) => this.filterList(e.target.value));
  }

  filterList(examId) {
    const filtered = examId ? this.attempts.filter((a) => a.examId === examId) : this.attempts;
    this.renderAttemptsList(filtered);
  }

  renderAttemptsList(list = this.attempts) {
    const container = document.getElementById("attempts-history-list");
    if (!container) return;
    if (!list.length) {
      container.innerHTML = `<p class="text-muted">No completed test attempts found.</p>`;
      return;
    }
    container.innerHTML = list.map((a) => {
      const title = this.examMap.get(a.examId) || a.examId || "Mock Test";
      const studentLabel = this.isAdmin ? ` • ${escapeHTML(this.userMap.get(a.uid) || a.uid)}` : "";
      const activeClass = this.activeAttempt?.id === a.id ? "active" : "";
      return `
        <button type="button" class="attempt-row ${activeClass}" data-attempt-id="${escapeHTML(a.id)}">
          <div>
            <strong>${escapeHTML(title)}</strong>
            <div class="text-muted">${escapeHTML(toDateLabel(a.submittedAt))}${studentLabel}</div>
          </div>
          <span class="badge">${Number(a.score ?? 0).toFixed(2)} pts (${Number(a.accuracy ?? 0).toFixed(1)}%)</span>
        </button>
      `;
    }).join("");

    container.querySelectorAll(".attempt-row").forEach((btn) => {
      btn.addEventListener("click", () => this.selectAttempt(btn.dataset.attemptId));
    });
  }

  renderEmptyState() {
    const detail = document.getElementById("result-detail-panel");
    if (detail) {
      detail.innerHTML = `<div class="card"><h3>No Test Result Available</h3><p class="text-muted">Complete a mock test to generate a detailed performance report.</p></div>`;
    }
  }

  async selectAttempt(attemptId) {
    const attempt = this.attempts.find((a) => a.id === attemptId);
    if (!attempt) return;
    this.activeAttempt = attempt;
    this.renderAttemptsList();

    const examSnap = attempt.examId ? await getDoc(doc(db, "mockTests", attempt.examId)) : null;
    const examData = examSnap?.exists() ? examSnap.data() : {};
    const questionIds = Array.isArray(examData.questionIds) ? examData.questionIds : Object.keys(attempt.answers || {});

    const questions = [];
    for (let i = 0; i < questionIds.length; i += 30) {
      const chunk = questionIds.slice(i, i + 30);
      const qSnap = await getDocs(query(collection(db, "mcqs"), where(documentId(), "in", chunk)));
      qSnap.forEach((d) => questions.push({ id: d.id, ...d.data() }));
    }

    // Load solutions only after attempt submission is verified (or as admin)
    const solutions = new Map();
    for (let i = 0; i < questionIds.length; i += 30) {
      const chunk = questionIds.slice(i, i + 30);
      const sSnap = await getDocs(query(collection(db, "mcqSolutions"), where(documentId(), "in", chunk))).catch(() => null);
      sSnap?.forEach((d) =>