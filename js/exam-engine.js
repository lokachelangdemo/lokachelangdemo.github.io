import { db, auth } from "./firebase-config.js";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  runTransaction,
  serverTimestamp,
  increment
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { formatDuration, showToast } from "./utilities.js";

export class ExamEngine {
  constructor({ examId, questions, durationMinutes, allowPause = false, marksPerQuestion = 1, negativeMarks = 0, examTitle = "", examType = "", onTick, onSubmitComplete }) {
    this.examId = examId;
    this.marksPerQuestion = Number(marksPerQuestion) || 1;
    this.negativeMarks = Number(negativeMarks) || 0;
    this.examTitle = examTitle;
    this.examType = examType;
    this.questions = questions;
    this.durationSec = durationMinutes * 60;
    this.allowPause = allowPause;
    this.onTick = onTick;
    this.onSubmitComplete = onSubmitComplete;

    this.storageKey = `slp_exam_${auth.currentUser?.uid}_${examId}`;
    this.currentIndex = 0;
    this.answers = {};       // { [mcqId]: "A" | "B" | "C" | "D" }
    this.reviewFlags = {};   // { [mcqId]: boolean }
    this.visited = {};       // { [mcqId]: boolean }
    this.pausedRemaining = null;
    this.endAtMs = null;
    this.submitted = false;
    this.timerId = null;
  }

  init() {
    let state = null;
    try { state = JSON.parse(localStorage.getItem(this.storageKey) || "null"); } catch { state = null; }
    if (state) {
      this.answers = state.answers || {};
      this.reviewFlags = state.reviewFlags || {};
      this.visited = state.visited || {};
      this.currentIndex = state.currentIndex || 0;
      this.endAtMs = state.endAtMs || (Date.now() + this.durationSec * 1000);
      this.pausedRemaining = state.pausedRemaining ?? null;
    } else {
      this.endAtMs = Date.now() + this.durationSec * 1000;
      this.visited[this.questions[0]?.id] = true;
      this.persist();
    }
    this.startTicker();
  }

  persist() {
    localStorage.setItem(this.storageKey, JSON.stringify({
      examId: this.examId,
      answers: this.answers,
      reviewFlags: this.reviewFlags,
      visited: this.visited,
      currentIndex: this.currentIndex,
      endAtMs: this.endAtMs,
      pausedRemaining: this.pausedRemaining
    }));
  }

  getRemainingSeconds() {
    if (this.pausedRemaining !== null) return Math.max(0, Math.floor(this.pausedRemaining));
    return Math.max(0, Math.floor((this.endAtMs - Date.now()) / 1000));
  }

  togglePause() {
    if (!this.allowPause) return showToast("Pausing is disabled for this test.", "warning");
    if (this.pausedRemaining === null) {
      this.pausedRemaining = this.getRemainingSeconds();
    } else {
      this.endAtMs = Date.now() + this.pausedRemaining * 1000;
      this.pausedRemaining = null;
    }
    this.persist();
  }

  getQuestionStatus(mcqId) {
    const hasAns = Boolean(this.answers[mcqId]);
    const marked = Boolean(this.reviewFlags[mcqId]);
    if (hasAns && marked) return "answered_marked";
    if (marked) return "marked";
    if (hasAns) return "answered";
    if (this.visited[mcqId]) return "not_answered";
    return "not_visited";
  }

  goTo(index) {
    if (index < 0 || index >= this.questions.length) return;
    this.currentIndex = index;
    this.visited[this.questions[index].id] = true;
    this.persist();
  }

  selectOption(mcqId, optionKey) {
    this.answers[mcqId] = optionKey;
    this.visited[mcqId] = true;
    this.persist();
  }

  clearResponse(mcqId) {
    delete this.answers[mcqId];
    this.persist();
  }

  saveAndNext(mcqId, optionKey) {
    if (optionKey) this.answers[mcqId] = optionKey;
    this.reviewFlags[mcqId] = false;
    this.goTo(Math.min(this.questions.length - 1, this.currentIndex + 1));
  }

  markForReviewAndNext(mcqId, optionKey) {
    if (optionKey) this.answers[mcqId] = optionKey;
    this.reviewFlags[mcqId] = true;
    this.goTo(Math.min(this.questions.length - 1, this.currentIndex + 1));
  }

  startTicker() {
    clearInterval(this.timerId);
    this.timerId = setInterval(() => {
      const rem = this.getRemainingSeconds();
      if (this.onTick) this.onTick(rem, formatDuration(rem));
      if (rem <= 0 && !this.submitted) {
        clearInterval(this.timerId);
        this.submitExam(true);
      }
    }, 1000);
  }

  async submitExam(autoSubmitted = false) {
    if (this.submitted) return;
    this.submitted = true;
    clearInterval(this.timerId);
    try {
      await this.gradeAndSave(autoSubmitted);
    } catch (err) {
      this.submitted = false; // allow a manual retry
      showToast(err.message || "Submission failed. Please try again.", "error");
      throw err;
    }
  }

  async gradeAndSave(autoSubmitted) {

    const uid = auth.currentUser.uid;
    const attemptId = `${uid}_${this.examId}`;
    const attemptRef = doc(db, "testAttempts", attemptId);

    // Fetch answer keys from mcqSolutions (protected by rules post-submission or admin)
    let correct = 0, incorrect = 0, unattempted = 0, score = 0, maxMarks = 0;
    const subjectBreakdown = {};
    const categoryBreakdown = {};
    const difficultyBreakdown = {};

    for (const q of this.questions) {
      const qMarks = Number(q.marks ?? this.marksPerQuestion);
      const qNeg = Number(q.negativeMarks ?? this.negativeMarks);
      maxMarks += qMarks;
      const chosen = this.answers[q.id] || null;
      const solSnap = await getDoc(doc(db, "mcqSolutions", q.id));
      const correctAns = solSnap.exists() ? solSnap.data().correctAnswer : null;

      const sKey = q.subjectId || "general";
      const cKey = q.categoryId || "general";
      const dKey = q.difficulty || "medium";
      subjectBreakdown[sKey] = subjectBreakdown[sKey] || { correct: 0, total: 0, score: 0 };
      categoryBreakdown[cKey] = categoryBreakdown[cKey] || { correct: 0, total: 0, score: 0 };
      difficultyBreakdown[dKey] = difficultyBreakdown[dKey] || { correct: 0, total: 0, score: 0 };

      subjectBreakdown[sKey].total++;
      categoryBreakdown[cKey].total++;
      difficultyBreakdown[dKey].total++;

      if (!chosen) {
        unattempted++;
      } else if (correctAns && chosen === correctAns) {
        correct++;
        score += qMarks;
        subjectBreakdown[sKey].correct++;
        subjectBreakdown[sKey].score += qMarks;
        categoryBreakdown[cKey].correct++;
        categoryBreakdown[cKey].score += qMarks;
        difficultyBreakdown[dKey].correct++;
        difficultyBreakdown[dKey].score += qMarks;
      } else {
        incorrect++;
        score -= qNeg;
        subjectBreakdown[sKey].score -= qNeg;
        categoryBreakdown[cKey].score -= qNeg;
        difficultyBreakdown[dKey].score -= qNeg;
      }
    }

    const attemptedCount = correct + incorrect;
    const accuracy = attemptedCount > 0 ? Number(((correct / attemptedCount) * 100).toFixed(2)) : 0;
    const percentage = maxMarks > 0 ? Number(((Math.max(0, score) / maxMarks) * 100).toFixed(2)) : 0;
    const elapsedSec = Math.max(0, this.durationSec - this.getRemainingSeconds());

    // Atomic duplicate-submission guard
    await runTransaction(db, async (tx) => {
      const existing = await tx.get(attemptRef);
      if (existing.exists()) throw new Error("Duplicate test submission blocked.");
      const userRef = doc(db, "users", uid);
      const u = (await tx.get(userRef)).data() || {};
      tx.set(doc(db, "leaderboard", uid), {
        name: u.name || u.displayName || "Student",
        photoURL: u.photoURL || "",
        totalPoints: Number(u.totalPoints || 0) + Number(Math.max(0, score).toFixed(2)),
        totalTests: Number(u.totalTests || 0) + 1,
        totalCorrect: Number(u.totalCorrect || 0) + correct,
        totalIncorrect: Number(u.totalIncorrect || 0) + incorrect
      });
      tx.set(attemptRef, {
        uid,
        examId: this.examId,
        examTitle: this.examTitle,
        examType: this.examType,
        answers: this.answers,
        totalQuestions: this.questions.length,
        correct,
        incorrect,
        unattempted,
        score: Number(score.toFixed(2)),
        maxMarks,
        percentage,
        accuracy,
        timeTakenSec: elapsedSec,
        autoSubmitted,
        subjectBreakdown,
        categoryBreakdown,
        difficultyBreakdown,
        submittedAt: serverTimestamp()
      });
      tx.update(doc(db, "users", uid), {
        totalTests: increment(1),
        totalPoints: increment(Number(Math.max(0, score).toFixed(2))),
        totalCorrect: increment(correct),
        totalIncorrect: increment(incorrect),
        totalAttemptedQuestions: increment(attemptedCount),
        lastTestAt: serverTimestamp()
      });
    });

    localStorage.removeItem(this.storageKey);
    if (this.onSubmitComplete) this.onSubmitComplete({ attemptId, score, accuracy, percentage });
  }
}