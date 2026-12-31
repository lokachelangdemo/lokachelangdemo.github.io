import { db } from "./firebase-config.js";
import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  serverTimestamp,
  where
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { confirmDialog, escapeHTML, showToast } from "./utilities.js";
import { emitStudentNotification } from "./notifications.js";

const DIFFICULTIES = ["easy", "easy-medium", "medium", "medium-hard", "hard"];

function toDatetimeLocal(ts) {
  if (!ts) return "";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export class MockTestsController {
  constructor({ mode = "admin" } = {}) {
    this.mode = mode;
    this.subjects = new Map();
    this.categories = new Map();
    this.mcqs = [];
    this.mockTests = [];
    this.editingId = null;
  }

  async init() {
    await this.loadData();
    if (this.mode === "admin") {
      this.populateFormOptions();
      this.bindAdminEvents();
      this.renderAdmin();
    } else {
      this.bindStudentEvents();
      this.renderStudentList();
    }
  }

  async loadData() {
    const [subjSnap, catSnap, mcqSnap, testsSnap] = await Promise.all([
      getDocs(query(collection(db, "subjects"), limit(200))),
      getDocs(query(collection(db, "categories"), limit(400))),
      getDocs(this.mode === "admin"
        ? query(collection(db, "mcqs"), limit(1000))
        : query(collection(db, "mcqs"), where("status", "==", "published"), limit(1))),
      getDocs(this.mode === "admin"
        ? query(collection(db, "mockTests"), orderBy("createdAt", "desc"), limit(200))
        : query(collection(db, "mockTests"), where("availability", "==", "published"), limit(200)))
    ]);

    this.subjects = new Map(subjSnap.docs.map((d) => [d.id, d.data().name || d.id]));
    this.categories = new Map(catSnap.docs.map((d) => [d.id, d.data().name || d.id]));
    this.mcqs = mcqSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    this.mockTests = testsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  populateFormOptions() {
    const subjContainer = document.getElementById("mock-subject-checks");
    const catContainer = document.getElementById("mock-category-checks");

    if (subjContainer) {
      subjContainer.innerHTML = [...this.subjects.entries()]
        .map(([id, name]) => `
          <label class="checkbox-label">
            <input type="checkbox" class="mock-subj-check" value="${escapeHTML(id)}" />
            <span>${escapeHTML(name)}</span>
          </label>
        `)
        .join("");
    }

    if (catContainer) {
      catContainer.innerHTML = [...this.categories.entries()]
        .map(([id, name]) => `
          <label class="checkbox-label">
            <input type="checkbox" class="mock-cat-check" value="${escapeHTML(id)}" />
            <span>${escapeHTML(name)}</span>
          </label>
        `)
        .join("");
    }

    this.renderQuestionPicker([]);
  }

  renderQuestionPicker(selectedIds = []) {
    const container = document.getElementById("mock-question-picker");
    if (!container) return;
    const selectedSet = new Set(selectedIds);
    const subjIds = new Set([...document.querySelectorAll(".mock-subj-check:checked")].map((c) => c.value));
    const catIds = new Set([...document.querySelectorAll(".mock-cat-check:checked")].map((c) => c.value));

    const matches = this.mcqs.filter((m) => {
      if (selectedSet.has(m.id)) return false;
      if (subjIds.size && !subjIds.has(m.subjectId)) return false;
      if (catIds.size && !catIds.has(m.categoryId)) return false;
      return true;
    }).slice(0, 200);
    // Selected questions always stay listed, so saving never drops them
    const pool = [...this.mcqs.filter((m) => selectedSet.has(m.id)), ...matches];

    container.innerHTML = pool.length
      ? pool.map((m) => `
          <label class="checkbox-label">
            <input type="checkbox" class="mock-q-check" value="${escapeHTML(m.id)}" ${selectedSet.has(m.id) ? "checked" : ""} />
            <span>[${escapeHTML(m.difficulty || "medium")}] ${escapeHTML((m.question || m.id).slice(0, 90))}</span>
          </label>
        `).join("")
      : `<p class="text-muted">No MCQs match the selected subjects/categories.</p>`;
  }

  bindAdminEvents() {
    document.getElementById("mock-pattern-preset")?.addEventListener("change", (e) => {
      const form = document.getElementById("mock-test-form");
      if (!form) return;
      const presets = {
        "SSC CHSL": { durationMinutes: 60, totalQuestions: 100, negativeMarks: 0.5 },
        "SSC CGL": { durationMinutes: 60, totalQuestions: 100, negativeMarks: 0.5 },
        "RRB NTPC": { durationMinutes: 90, totalQuestions: 100, negativeMarks: 0.33 },
        "General Competitive Exams": { durationMinutes: 60, totalQuestions: 50, negativeMarks: 0.25 },
        "Custom Mock Tests": { durationMinutes: 45, totalQuestions: 25, negativeMarks: 0.25 }
      };
      const preset = presets[e.target.value];
      if (!preset) return;
      form.elements.durationMinutes.value = preset.durationMinutes;
      form.elements.totalQuestions.value = preset.totalQuestions;
      form.elements.negativeMarks.value = preset.negativeMarks;
    });

    document.getElementById("mock-auto-select-btn")?.addEventListener("click", () => this.autoSelectByDistribution());
    document.getElementById("mock-subject-checks")?.addEventListener("change", () => this.renderQuestionPicker(this.getSelectedQuestionIds()));
    document.getElementById("mock-category-checks")?.addEventListener("change", () => this.renderQuestionPicker(this.getSelectedQuestionIds()));
    document.getElementById("mock-test-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await this.saveMockTest(e.currentTarget);
    });
    document.getElementById("mock-cancel-edit")?.addEventListener("click", () => this.resetForm());
  }

  getSelectedQuestionIds() {
    return [...document.querySelectorAll(".mock-q-check:checked")].map((c) => c.value);
  }

  autoSelectByDistribution() {
    const form = document.getElementById("mock-test-form");
    if (!form) return;
    const subjIds = new Set([...document.querySelectorAll(".mock-subj-check:checked")].map((c) => c.value));
    const catIds = new Set([...document.querySelectorAll(".mock-cat-check:checked")].map((c) => c.value));

    const pool = this.mcqs.filter((m) => {
      if (m.status === "draft") return false;
      if (subjIds.size && !subjIds.has(m.subjectId)) return false;
      if (catIds.size && !catIds.has(m.categoryId)) return false;
      return true;
    });

    const picked = [];
    for (const lvl of DIFFICULTIES) {
      const target = Math.max(0, Number(form.elements[`dist_${lvl}`]?.value || 0));
      const matching = pool.filter((m) => (m.difficulty || "medium").toLowerCase() === lvl).slice(0, target);
      matching.forEach((m) => picked.push(m.id));
    }

    this.renderQuestionPicker(picked);
    showToast(`Auto-selected ${picked.length} MCQs based on difficulty distribution.`, "info");
  }

  resetForm() {
    this.editingId = null;
    document.getElementById("mock-test-form")?.reset();
    document.getElementById("mock-cancel-edit")?.classList.add("hidden");
    this.renderQuestionPicker([]);
  }

  startEdit(id) {
    const t = this.mockTests.find((x) => x.id === id);
    const form = document.getElementById("mock-test-form");
    if (!t || !form) return;

    this.editingId = id;
    form.elements.title.value = t.title || "";
    form.elements.examType.value = t.examType || "SSC CHSL";
    form.elements.description.value = t.description || "";
    form.elements.durationMinutes.value = t.durationMinutes ?? 60;
    form.elements.totalQuestions.value = t.totalQuestions ?? (t.questionIds?.length || 0);
    form.elements.totalMarks.value = t.totalMarks ?? 100;
    form.elements.negativeMarks.value = t.negativeMarks ?? 0.5;
    form.elements.startDate.value = toDatetimeLocal(t.startDate);
    form.elements.endDate.value = toDatetimeLocal(t.endDate);
    form.elements.availability.value = t.availability || "published";
    form.elements.allowPause.checked = Boolean(t.allowPause);
    form.elements.allowCustomTimer.checked = Boolean(t.allowCustomTimer);
    form.elements.instructions.value = t.instructions || "";

    DIFFICULTIES.forEach((lvl) => {
      if (form.elements[`dist_${lvl}`]) {
        form.elements[`dist_${lvl}`].value = t.difficultyDistribution?.[lvl] ?? 0;
      }
    });

    const subjSet = new Set(t.subjectIds || []);
    const catSet = new Set(t.categoryIds || []);
    document.querySelectorAll(".mock-subj-check").forEach((c) => (c.checked = subjSet.has(c.value)));
    document.querySelectorAll(".mock-cat-check").forEach((c) => (c.checked = catSet.has(c.value)));
    this.renderQuestionPicker(t.questionIds || []);
    document.getElementById("mock-cancel-edit")?.classList.remove("hidden");
  }

  async saveMockTest(form) {
    const f = form.elements;
    const title = String(f.title.value || "").trim();
    const questionIds = this.getSelectedQuestionIds();
    if (!title) return showToast("Mock test title is required.", "warning");
    if (!questionIds.length) return showToast("Select at least one MCQ for this mock test.", "warning");

    const id = this.editingId || doc(collection(db, "mockTests")).id;
    const subjectIds = [...document.querySelectorAll(".mock-subj-check:checked")].map((c) => c.value);
    const categoryIds = [...document.querySelectorAll(".mock-cat-check:checked")].map((c) => c.value);

    const difficultyDistribution = {};
    DIFFICULTIES.forEach((lvl) => {
      difficultyDistribution[lvl] = Math.max(0, Number(f[`dist_${lvl}`]?.value || 0));
    });

    const availability = f.availability.value === "draft" ? "draft" : "published";
    const startDate = f.startDate.value ? new Date(f.startDate.value) : null;
    const endDate = f.endDate.value ? new Date(f.endDate.value) : null;

    const payload = {
      title,
      examType: f.examType.value || "Custom Mock Tests",
      description: String(f.description.value || "").trim(),
      subjectIds,
      categoryIds,
      questionIds,
      difficultyDistribution,
      totalQuestions: Number(f.totalQuestions.value || questionIds.length),
      totalMarks: Number(f.totalMarks.value || questionIds.length),
      durationMinutes: Math.max(5, Number(f.durationMinutes.value || 60)),
      negativeMarks: Math.max(0, Number(f.negativeMarks.value ?? 0.25)),
      startDate,
      endDate,
      availability,
      allowPause: Boolean(f.allowPause.checked),
      allowCustomTimer: Boolean(f.allowCustomTimer.checked),
      instructions: String(f.instructions.value || "").trim(),
      updatedAt: serverTimestamp()
    };
    if (!this.editingId) payload.createdAt = serverTimestamp();

    await setDoc(doc(db, "mockTests", id), payload, { merge: true });

    if (!this.editingId && availability === "published") {
      await emitStudentNotification({
        type: "new_mock_test",
        title: "New Mock Test Available",
        message: `${payload.examType}: "${title}" (${payload.durationMinutes} mins).`
      }).catch(() => {});
    }

    showToast(this.editingId ? "Mock test updated." : "Mock test created.", "success");
    this.resetForm();
    await this.loadData();
    this.renderAdmin();
  }

  async toggleAvailability(id) {
    const t = this.mockTests.find((x) => x.id === id);
    if (!t) return;
    const next = t.availability === "published" ? "draft" : "published";
    await updateDoc(doc(db, "mockTests", id), { availability: next, updatedAt: serverTimestamp() });
    showToast(`Mock test marked ${next}.`, "success");
    await this.loadData();
    this.renderAdmin();
  }

  async deleteMockTest(id) {
    const t = this.mockTests.find((x) => x.id === id);
    const ok = await confirmDialog({
      title: "Delete Mock Test?",
      message: `Delete "${t?.title || id}"? Past student attempts remain preserved.`,
      confirmText: "Delete",
      danger: true
    });
    if (!ok) return;
    await deleteDoc(doc(db, "mockTests", id));
    showToast("Mock test deleted.", "success");
    await this.loadData();
    this.renderAdmin();
  }

  renderAdmin() {
    const tbody = document.getElementById("mock-tests-tbody");
    if (!tbody) return;
    tbody.innerHTML = this.mockTests.length
      ? this.mockTests.map((t) => `
          <tr>
            <td><strong>${escapeHTML(t.title)}</strong><div class="text-muted">${escapeHTML(t.description || "")}</div></td>
            <td><span class="badge">${escapeHTML(t.examType || "Custom")}</span></td>
            <td>${(t.questionIds || []).length} Qs</td>
            <td>${t.durationMinutes || 60} min</td>
            <td>-${Number(t.negativeMarks ?? 0)}</td>
            <td><span class="badge ${t.availability === "published" ? "status-active" : "status-inactive"}">${escapeHTML(t.availability || "draft")}</span></td>
            <td class="actions-cell">
              <button type="button" class="btn btn-ghost btn-sm mock-edit" data-id="${escapeHTML(t.id)}">Edit</button>
              <button type="button" class="btn btn-ghost btn-sm mock-toggle" data-id="${escapeHTML(t.id)}">${t.availability === "published" ? "Draft" : "Publish"}</button>
              <button type="button" class="btn btn-danger btn-sm mock-del" data-id="${escapeHTML(t.id)}">Delete</button>
            </td>
          </tr>
        `).join("")
      : `<tr><td colspan="7" class="text-muted">No mock tests created yet.</td></tr>`;

    tbody.querySelectorAll(".mock-edit").forEach((b) => b.addEventListener("click", () => this.startEdit(b.dataset.id)));
    tbody.querySelectorAll(".mock-toggle").forEach((b) => b.addEventListener("click", () => this.toggleAvailability(b.dataset.id)));
    tbody.querySelectorAll(".mock-del").forEach((b) => b.addEventListener("click", () => this.deleteMockTest(b.dataset.id)));
  }

  bindStudentEvents() {
    document.getElementById("student-exam-filter")?.addEventListener("change", () => this.renderStudentList());
  }

  renderStudentList() {
    const grid = document.getElementById("student-mock-tests-grid");
    if (!grid) return;
    const filter = document.getElementById("student-exam-filter")?.value || "";
    const now = Date.now();

    const list = this.mockTests.filter((t) => {
      if (t.availability !== "published") return false;
      if (filter && t.examType !== filter) return false;
      const start = t.startDate?.toDate ? t.startDate.toDate().getTime() : (t.startDate ? new Date(t.startDate).getTime() : null);
      const end = t.endDate?.toDate ? t.endDate.toDate().getTime() : (t.endDate ? new Date(t.endDate).getTime() : null);
      if (start && now < start) return false;
      if (end && now > end) return false;
      return true;
    });

    grid.innerHTML = list.length
      ? list.map((t) => {
          const timerSelect = t.allowCustomTimer
            ? `
              <select class="custom-duration-select" data-exam-id="${escapeHTML(t.id)}">
                <option value="${t.durationMinutes || 60}">Default (${t.durationMinutes || 60} min)</option>
                <option value="15">15 min</option>
                <option value="30">30 min</option>
                <option value="45">45 min</option>
                <option value="60">60 min</option>
                <option value="90">90 min</option>
                <option value="120">120 min</option>
              </select>
            `
            : "";
          return `
            <article class="card">
              <div class="form-row between">
                <span class="badge">${escapeHTML(t.examType || "CBT")}</span>
                <small class="text-muted">${(t.questionIds || []).length} Qs • ${t.durationMinutes || 60} min</small>
              </div>
              <h3 class="mt-2">${escapeHTML(t.title)}</h3>
              <p class="text-muted">${escapeHTML(t.description || t.instructions || "")}</p>
              <div class="header-actions mt-4">
                ${timerSelect}
                <button type="button" class="btn btn-primary start-exam-btn" data-exam-id="${escapeHTML(t.id)}">Start Exam</button>
              </div>
            </article>
          `;
        }).join("")
      : `<p class="text-muted">No active mock tests available right now.</p>`;

    grid.querySelectorAll(".start-exam-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const examId = btn.dataset.examId;
        const sel = grid.querySelector(`.custom-duration-select[data-exam-id="${examId}"]`);
        const duration = sel ? `&duration=${encodeURIComponent(sel.value)}` : "";
        window.location.href = `./exam.html?examId=${encodeURIComponent(examId)}${duration}`;
      });
    });
  }
}