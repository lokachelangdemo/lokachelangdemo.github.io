import { db, storage } from "./firebase-config.js";
import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-storage.js";
import { compressImageFile, confirmDialog, escapeHTML, showToast } from "./utilities.js";

export class CategoriesController {
  constructor() {
    this.subjects = new Map();
    this.categories = [];
    this.counts = { ebooks: new Map(), mcqs: new Map() };
    this.editingId = null;
  }

  async init() {
    await this.loadData();
    this.populateSubjectSelects();
    this.bindEvents();
    this.render();
  }

  async loadData() {
    const [subjSnap, catSnap, ebookSnap, mcqSnap] = await Promise.all([
      getDocs(query(collection(db, "subjects"), limit(200))),
      getDocs(query(collection(db, "categories"), limit(500))),
      getDocs(query(collection(db, "ebooks"), limit(400))),
      getDocs(query(collection(db, "mcqs"), limit(1000)))
    ]);

    this.subjects = new Map(subjSnap.docs.map((d) => [d.id, d.data().name || d.id]));

    const ebookCount = new Map();
    const mcqCount = new Map();
    ebookSnap.forEach((d) => {
      const cid = d.data().categoryId;
      if (cid) ebookCount.set(cid, (ebookCount.get(cid) || 0) + 1);
    });
    mcqSnap.forEach((d) => {
      const cid = d.data().categoryId;
      if (cid) mcqCount.set(cid, (mcqCount.get(cid) || 0) + 1);
    });
    this.counts = { ebooks: ebookCount, mcqs: mcqCount };

    this.categories = catSnap.docs
      .map((d) => ({ id: d.id, active: true, ...d.data() }))
      .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  }

  populateSubjectSelects() {
    const options = [...this.subjects.entries()]
      .map(([id, name]) => `<option value="${escapeHTML(id)}">${escapeHTML(name)}</option>`)
      .join("");

    const formSel = document.getElementById("category-form-subject");
    const filterSel = document.getElementById("category-filter-subject");
    if (formSel) formSel.innerHTML = `<option value="">Select Subject</option>${options}`;
    if (filterSel) filterSel.innerHTML = `<option value="">All Subjects</option>${options}`;
  }

  bindEvents() {
    document.getElementById("category-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await this.saveCategory(e.currentTarget);
    });
    document.getElementById("category-cancel-edit")?.addEventListener("click", () => this.resetForm());
    document.getElementById("category-filter-subject")?.addEventListener("change", () => this.render());
    document.getElementById("category-search")?.addEventListener("input", () => this.render());
  }

  resetForm() {
    this.editingId = null;
    document.getElementById("category-form")?.reset();
    document.getElementById("category-cancel-edit")?.classList.add("hidden");
  }

  startEdit(id) {
    const c = this.categories.find((x) => x.id === id);
    const form = document.getElementById("category-form");
    if (!c || !form) return;
    this.editingId = id;
    form.elements.subjectId.value = c.subjectId || "";
    form.elements.name.value = c.name || "";
    form.elements.description.value = c.description || "";
    form.elements.active.checked = c.active !== false;
    document.getElementById("category-cancel-edit")?.classList.remove("hidden");
  }

  async saveCategory(form) {
    const f = form.elements;
    const subjectId = f.subjectId.value;
    const name = String(f.name.value || "").trim();
    if (!subjectId || !name) return showToast("Subject and category name are required.", "warning");

    const id = this.editingId || doc(collection(db, "categories")).id;
    const existing = this.categories.find((x) => x.id === id) || {};

    let imageUrl = existing.imageUrl || "";
    const file = f.image?.files?.[0];
    if (file) {
      const blob = await compressImageFile(file, 700, 0.78);
      try {
        const objRef = ref(storage, `categories/${id}.jpg`);
        await uploadBytes(objRef, blob);
        imageUrl = await getDownloadURL(objRef);
      } catch {
        imageUrl = await new Promise((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ""));
          r.readAsDataURL(blob);
        });
      }
    }

    const payload = {
      subjectId,
      name,
      description: String(f.description.value || "").trim(),
      active: Boolean(f.active.checked),
      imageUrl,
      updatedAt: serverTimestamp()
    };
    if (!this.editingId) payload.createdAt = serverTimestamp();

    await setDoc(doc(db, "categories", id), payload, { merge: true });
    showToast(this.editingId ? "Category updated." : "Category created.", "success");
    this.resetForm();
    await this.loadData();
    this.render();
  }

  async toggleActive(id) {
    const c = this.categories.find((x) => x.id === id);
    if (!c) return;
    const next = c.active === false;
    await updateDoc(doc(db, "categories", id), { active: next, updatedAt: serverTimestamp() });
    showToast(`Category ${next ? "activated" : "deactivated"}.`, "success");
    await this.loadData();
    this.render();
  }

  async deleteCategory(id) {
    const c = this.categories.find((x) => x.id === id);
    const ok = await confirmDialog({
      title: "Delete Category?",
      message: `Delete "${c?.name || id}"?`,
      confirmText: "Delete",
      danger: true
    });
    if (!ok) return;
    await deleteDoc(doc(db, "categories", id));
    showToast("Category deleted.", "success");
    await this.loadData();
    this.render();
  }

  render() {
    const tbody = document.getElementById("categories-tbody");
    if (!tbody) return;
    const subjFilter = document.getElementById("category-filter-subject")?.value || "";
    const q = (document.getElementById("category-search")?.value || "").trim().toLowerCase();

    const rows = this.categories.filter((c) => {
      if (subjFilter && c.subjectId !== subjFilter) return false;
      if (q && !`${c.name || ""} ${c.description || ""}`.toLowerCase().includes(q)) return false;
      return true;
    });

    tbody.innerHTML = rows.length
      ? rows.map((c) => {
          const active = c.active !== false;
          return `
            <tr>
              <td><strong>${escapeHTML(c.name)}</strong><div class="text-muted">${escapeHTML(c.description || "")}</div></td>
              <td>${escapeHTML(this.subjects.get(c.subjectId) || c.subjectId)}</td>
              <td>${this.counts.mcqs.get(c.id) || 0}</td>
              <td>${this.counts.ebooks.get(c.id) || 0}</td>
              <td><span class="badge ${active ? "status-active" : "status-inactive"}">${active ? "Active" : "Inactive"}</span></td>
              <td class="actions-cell">
                <button type="button" class="btn btn-ghost btn-sm cat-edit" data-id="${escapeHTML(c.id)}">Edit</button>
                <button type="button" class="btn btn-ghost btn-sm cat-toggle" data-id="${escapeHTML(c.id)}">${active ? "Deactivate" : "Activate"}</button>
                <button type="button" class="btn btn-danger btn-sm cat-del" data-id="${escapeHTML(c.id)}">Delete</button>
              </td>
            </tr>
          `;
        }).join("")
      : `<tr><td colspan="6" class="text-muted">No categories match the current filter.</td></tr>`;

    tbody.querySelectorAll(".cat-edit").forEach((b) => b.addEventListener("click", () => this.startEdit(b.dataset.id)));
    tbody.querySelectorAll(".cat-toggle").forEach((b) => b.addEventListener("click", () => this.toggleActive(b.dataset.id)));
    tbody.querySelectorAll(".cat-del").forEach((b) => b.addEventListener("click", () => this.deleteCategory(b.dataset.id)));
  }
}