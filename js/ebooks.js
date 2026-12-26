import { db, auth, storage } from "./firebase-config.js";
import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-storage.js";
import { compressImageFile, confirmDialog, escapeHTML, showToast } from "./utilities.js";
import { emitStudentNotification } from "./notifications.js";

export class EbooksController {
  constructor({ mode = "admin" } = {}) {
    this.mode = mode;
    this.subjects = new Map();
    this.categories = new Map();
    this.ebooks = [];
    this.mcqs = [];
    this.progressByEbook = new Map();
    this.editingId = null;
  }

  async init() {
    await this.loadData();
    if (this.mode === "admin") {
      this.populateSelects();
      this.bindAdminEvents();
      this.renderAdmin();
    } else {
      this.populateStudentFilters();
      this.bindStudentEvents();
      this.renderStudentCatalog();
    }
  }

  async loadData() {
    const uid = auth.currentUser?.uid;
    const queries = [
      getDocs(query(collection(db, "subjects"), limit(200))),
      getDocs(query(collection(db, "categories"), limit(400))),
      getDocs(this.mode === "admin"
        ? query(collection(db, "ebooks"), orderBy("createdAt", "desc"), limit(300))
        : query(collection(db, "ebooks"), where("status", "==", "published"), limit(300))),
      getDocs(this.mode === "admin"
        ? query(collection(db, "mcqs"), limit(1000))
        : query(collection(db, "mcqs"), where("status", "==", "published"), limit(1000)))
    ];
    if (this.mode === "student" && uid) {
      queries.push(getDocs(query(collection(db, "readingProgress"), where("uid", "==", uid), limit(300))));
    }

    const [subjSnap, catSnap, ebookSnap, mcqSnap, progSnap] = await Promise.all(queries);
    this.subjects = new Map(subjSnap.docs.map((d) => [d.id, d.data().name || d.id]));
    this.categories = new Map(catSnap.docs.map((d) => [d.id, d.data().name || d.id]));
    this.ebooks = ebookSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    this.mcqs = mcqSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    this.progressByEbook.clear();
    progSnap?.forEach((d) => {
      const data = d.data();
      if (data.ebookId) this.progressByEbook.set(data.ebookId, data);
    });
  }

  populateSelects() {
    const subjOpts = [...this.subjects.entries()].map(([id, name]) => `<option value="${escapeHTML(id)}">${escapeHTML(name)}</option>`).join("");
    const catOpts = [...this.categories.entries()].map(([id, name]) => `<option value="${escapeHTML(id)}">${escapeHTML(name)}</option>`).join("");

    const subjEl = document.getElementById("ebook-form-subject");
    const catEl = document.getElementById("ebook-form-category");
    if (subjEl) subjEl.innerHTML = `<option value="">Select Subject</option>${subjOpts}`;
    if (catEl) catEl.innerHTML = `<option value="">Select Category</option>${catOpts}`;
    this.renderMcqLinkerChecklist([]);
  }

  renderMcqLinkerChecklist(linkedIds = []) {
    const container = document.getElementById("ebook-mcq-linker");
    if (!container) return;
    const linkedSet = new Set(linkedIds);
    const items = this.mcqs.slice(0, 150);

    container.innerHTML = items.length
      ? items.map((m) => `
          <label class="checkbox-label">
            <input type="checkbox" class="ebook-mcq-check" value="${escapeHTML(m.id)}" ${linkedSet.has(m.id) ? "checked" : ""} />
            <span>${escapeHTML((m.question || m.id).slice(0, 85))}</span>
          </label>
        `).join("")
      : `<p class="text-muted">No MCQs available to link yet.</p>`;
  }

  bindAdminEvents() {
    document.getElementById("ebook-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await this.saveEbook(e.currentTarget);
    });
    document.getElementById("ebook-cancel-edit")?.addEventListener("click", () => this.resetForm());
    document.getElementById("ebook-search")?.addEventListener("input", () => this.renderAdmin());
  }

  resetForm() {
    this.editingId = null;
    document.getElementById("ebook-form")?.reset();
    document.getElementById("ebook-cancel-edit")?.classList.add("hidden");
    this.renderMcqLinkerChecklist([]);
  }

  startEdit(id) {
    const b = this.ebooks.find((x) => x.id === id);
    const form = document.getElementById("ebook-form");
    if (!b || !form) return;

    this.editingId = id;
    form.elements.title.value = b.title || "";
    form.elements.subjectId.value = b.subjectId || "";
    form.elements.categoryId.value = b.categoryId || "";
    form.elements.chapter.value = b.chapter || "";
    form.elements.description.value = b.description || "";
    form.elements.content.value = b.content || "";
    form.elements.pdfUrl.value = b.pdfUrl || "";
    form.elements.author.value = b.author || "";
    form.elements.publicationDate.value = b.publicationDate || "";
    form.elements.difficulty.value = b.difficulty || "medium";
    form.elements.readingTimeMin.value = b.readingTimeMin ?? 20;
    form.elements.totalPages.value = b.totalPages ?? 1;
    form.elements.status.value = b.status || "published";

    const linkedIds = this.mcqs.filter((m) => m.ebookId === id).map((m) => m.id);
    this.renderMcqLinkerChecklist(linkedIds);
    document.getElementById("ebook-cancel-edit")?.classList.remove("hidden");
  }

  async saveEbook(form) {
    const f = form.elements;
    const title = String(f.title.value || "").trim();
    if (!title) return showToast("E-book title is required.", "warning");

    const id = this.editingId || doc(collection(db, "ebooks")).id;
    const existing = this.ebooks.find((x) => x.id === id) || {};

    let coverUrl = existing.coverUrl || "";
    const coverFile = f.coverImage?.files?.[0];
    if (coverFile) {
      const blob = await compressImageFile(coverFile, 800, 0.78);
      try {
        const objRef = ref(storage, `ebooks/${id}/cover.jpg`);
        await uploadBytes(objRef, blob);
        coverUrl = await getDownloadURL(objRef);
      } catch {
        coverUrl = await new Promise((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ""));
          r.readAsDataURL(blob);
        });
      }
    }

    let pdfUrl = String(f.pdfUrl.value || "").trim() || existing.pdfUrl || "";
    const pdfFile = f.pdfFile?.files?.[0];
    if (pdfFile) {
      if (pdfFile.type !== "application/pdf") return showToast("Only PDF files are supported for upload.", "warning");
      if (pdfFile.size > 15 * 1024 * 1024) return showToast("PDF exceeds 15 MB limit.", "warning");
      try {
        const pdfRef = ref(storage, `ebooks/${id}/book.pdf`);
        await uploadBytes(pdfRef, pdfFile);
        pdfUrl = await getDownloadURL(pdfRef);
      } catch (err) {
        console.warn("PDF Storage upload unavailable; keep external URL if provided.", err);
        showToast("Storage upload unavailable on current quota; paste a public PDF URL instead.", "warning");
      }
    }

    const status = f.status.value === "draft" ? "draft" : "published";
    const payload = {
      title,
      subjectId: f.subjectId.value || "",
      categoryId: f.categoryId.value || "",
      chapter: String(f.chapter.value || "").trim(),
      description: String(f.description.value || "").trim(),
      content: String(f.content.value || ""),
      coverUrl,
      pdfUrl,
      author: String(f.author.value || "").trim(),
      publicationDate: String(f.publicationDate.value || ""),
      difficulty: f.difficulty.value || "medium",
      readingTimeMin: Math.max(1, Number(f.readingTimeMin.value || 20)),
      totalPages: Math.max(1, Number(f.totalPages.value || 1)),
      status,
      updatedAt: serverTimestamp()
    };
    if (!this.editingId) payload.createdAt = serverTimestamp();

    await setDoc(doc(db, "ebooks", id), payload, { merge: true });

    // Sync E-book-to-MCQ links in Firestore
    const selectedMcqIds = new Set(
      [...document.querySelectorAll(".ebook-mcq-check:checked")].map((cb) => cb.value)
    );
    const batch = writeBatch(db);
    let batchOps = 0;
    const shown = new Set([...document.querySelectorAll(".ebook-mcq-check")].map((cb) => cb.value));
    this.mcqs.filter((m) => shown.has(m.id)).forEach((m) => {
      const shouldLink = selectedMcqIds.has(m.id);
      const currentlyLinked = m.ebookId === id;
      if (shouldLink && !currentlyLinked) {
        batch.update(doc(db, "mcqs", m.id), { ebookId: id });
        batchOps++;
      } else if (!shouldLink && currentlyLinked) {
        batch.update(doc(db, "mcqs", m.id), { ebookId: "" });
        batchOps++;
      }
    });
    if (batchOps > 0) await batch.commit();

    if (!this.editingId && status === "published") {
      await emitStudentNotification({
        type: "new_ebook",
        title: "New E-book Published",
        message: `"${title}" is now available in the E-books library.`
      }).catch(() => {});
    }

    showToast(this.editingId ? "E-book and MCQ links updated." : "E-book published.", "success");
    this.resetForm();
    await this.loadData();
    this.renderAdmin();
  }

  async toggleStatus(id) {
    const b = this.ebooks.find((x) => x.id === id);
    if (!b) return;
    const next = b.status === "published" ? "draft" : "published";
    await updateDoc(doc(db, "ebooks", id), { status: next, updatedAt: serverTimestamp() });
    showToast(`E-book marked ${next}.`, "success");
    await this.loadData();
    this.renderAdmin();
  }

  async deleteEbook(id) {
    const b = this.ebooks.find((x) => x.id === id);
    const ok = await confirmDialog({
      title: "Delete E-book?",
      message: `Delete "${b?.title || id}"? Linked MCQs will be unlinked.`,
      confirmText: "Delete",
      danger: true
    });
    if (!ok) return;
    const linked = this.mcqs.filter((m) => m.ebookId === id);
    for (let i = 0; i < linked.length; i += 400) {
      const batch = writeBatch(db);
      linked.slice(i, i + 400).forEach((m) => batch.update(doc(db, "mcqs", m.id), { ebookId: "" }));
      await batch.commit();
    }
    await deleteDoc(doc(db, "ebooks", id));
    showToast("E-book deleted.", "success");
    await this.loadData();
    this.renderAdmin();
  }

  renderAdmin() {
    const tbody = document.getElementById("ebooks-tbody");
    if (!tbody) return;
    const q = (document.getElementById("ebook-search")?.value || "").trim().toLowerCase();
    const rows = this.ebooks.filter((b) => !q || `${b.title || ""} ${b.chapter || ""} ${b.author || ""}`.toLowerCase().includes(q));

    tbody.innerHTML = rows.length
      ? rows.map((b) => {
          const linkedCount = this.mcqs.filter((m) => m.ebookId === b.id).length;
          return `
            <tr>
              <td><strong>${escapeHTML(b.title)}</strong><div class="text-muted">${escapeHTML(b.chapter || "")}</div></td>
              <td>${escapeHTML(this.subjects.get(b.subjectId) || "—")}</td>
              <td>${escapeHTML(this.categories.get(b.categoryId) || "—")}</td>
              <td><span class="badge">${escapeHTML(b.difficulty || "medium")}</span></td>
              <td>${linkedCount}</td>
              <td><span class="badge ${b.status === "published" ? "status-active" : "status-inactive"}">${escapeHTML(b.status || "draft")}</span></td>
              <td class="actions-cell">
                <button type="button" class="btn btn-ghost btn-sm ebook-edit" data-id="${escapeHTML(b.id)}">Edit</button>
                <button type="button" class="btn btn-ghost btn-sm ebook-toggle" data-id="${escapeHTML(b.id)}">${b.status === "published" ? "Draft" : "Publish"}</button>
                <button type="button" class="btn btn-danger btn-sm ebook-del" data-id="${escapeHTML(b.id)}">Delete</button>
              </td>
            </tr>
          `;
        }).join("")
      : `<tr><td colspan="7" class="text-muted">No e-books found.</td></tr>`;

    tbody.querySelectorAll(".ebook-edit").forEach((btn) => btn.addEventListener("click", () => this.startEdit(btn.dataset.id)));
    tbody.querySelectorAll(".ebook-toggle").forEach((btn) => btn.addEventListener("click", () => this.toggleStatus(btn.dataset.id)));
    tbody.querySelectorAll(".ebook-del").forEach((btn) => btn.addEventListener("click", () => this.deleteEbook(btn.dataset.id)));
  }

  populateStudentFilters() {
    const sel = document.getElementById("student-ebook-subject");
    if (!sel) return;
    sel.innerHTML = `<option value="">All Subjects</option>`
      + [...this.subjects.entries()].map(([id, name]) => `<option value="${escapeHTML(id)}">${escapeHTML(name)}</option>`).join("");
  }

  bindStudentEvents() {
    document.getElementById("student-ebook-subject")?.addEventListener("change", () => this.renderStudentCatalog());
    document.getElementById("student-ebook-status")?.addEventListener("change", () => this.renderStudentCatalog());
    document.getElementById("student-ebook-search")?.addEventListener("input", () => this.renderStudentCatalog());
  }

  renderStudentCatalog() {
    const grid = document.getElementById("student-ebooks-grid");
    if (!grid) return;
    const subjFilter = document.getElementById("student-ebook-subject")?.value || "";
    const statusFilter = document.getElementById("student-ebook-status")?.value || "";
    const q = (document.getElementById("student-ebook-search")?.value || "").trim().toLowerCase();

    const list = this.ebooks.filter((b) => {
      if (b.status !== "published") return false;
      if (subjFilter && b.subjectId !== subjFilter) return false;
      const progStatus = this.progressByEbook.get(b.id)?.status || "not_started";
      if (statusFilter && progStatus !== statusFilter) return false;
      if (q && !`${b.title || ""} ${b.description || ""}`.toLowerCase().includes(q)) return false;
      return true;
    });

    grid.innerHTML = list.length
      ? list.map((b) => {
          const prog = this.progressByEbook.get(b.id);
          const status = prog?.status || "not_started";
          const pct = Number(prog?.percentComplete || 0);
          const linkedMcqs = this.mcqs.filter((m) => m.ebookId === b.id).length;
          return `
            <article class="card ebook-card">
              ${b.coverUrl ? `<img src="${escapeHTML(b.coverUrl)}" alt="${escapeHTML(b.title)}" class="card-cover" />` : ""}
              <div class="card-body">
                <div class="form-row between">
                  <span class="badge">${escapeHTML(status.replace("_", " "))}</span>
                  <small class="text-muted">${pct}% • ${linkedMcqs} MCQs</small>
                </div>
                <h3 class="mt-2">${escapeHTML(b.title)}</h3>
                <p class="text-muted">${escapeHTML(b.description || "")}</p>
                <div class="header-actions mt-4">
                  <a class="btn btn-primary" href="./reader.html?ebookId=${encodeURIComponent(b.id)}">
                    ${status === "not_started" ? "Open E-book" : "Resume Reading"}
                  </a>
                  ${linkedMcqs > 0 ? `<a class="btn btn-secondary" href="./practice.html?mode=ebook&ebookId=${encodeURIComponent(b.id)}">Practice</a>` : ""}
                </div>
              </div>
            </article>
          `;
        }).join("")
      : `<p class="text-muted">No published e-books match your filter.</p>`;
  }
}