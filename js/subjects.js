import { db, storage } from "./firebase-config.js";
import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-storage.js";
import { compressImageFile, confirmDialog, escapeHTML, showToast } from "./utilities.js";

async function uploadMediaWithFallback(file, path, maxWidth = 800) {
  const blob = await compressImageFile(file, maxWidth, 0.78);
  try {
    const objRef = ref(storage, path);
    await uploadBytes(objRef, blob);
    return await getDownloadURL(objRef);
  } catch (err) {
    console.warn("Storage unavailable; falling back to data URI.", err);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Image encoding failed."));
      reader.readAsDataURL(blob);
    });
  }
}

export class SubjectsController {
  constructor({ mode = "admin", onSelectSubject = null } = {}) {
    this.mode = mode;
    this.onSelectSubject = onSelectSubject;
    this.subjects = [];
    this.counts = { categories: new Map(), ebooks: new Map(), mcqs: new Map() };
    this.editingId = null;
  }

  async init() {
    await this.loadData();
    if (this.mode === "admin") {
      this.bindAdminEvents();
      this.renderAdmin();
    } else {
      this.bindStudentEvents();
      this.renderStudentCards();
    }
  }

  async loadData() {
    const published = this.mode === "admin" ? [] : [where("status", "==", "published")];
    const [subjSnap, catSnap, ebookSnap, mcqSnap] = await Promise.all([
      getDocs(query(collection(db, "subjects"), limit(200))),
      getDocs(query(collection(db, "categories"), limit(500))),
      getDocs(query(collection(db, "ebooks"), ...published, limit(400))),
      getDocs(query(collection(db, "mcqs"), ...published, limit(1000)))
    ]);

    const bump = (map, id) => id && map.set(id, (map.get(id) || 0) + 1);
    const catCount = new Map();
    const ebookCount = new Map();
    const mcqCount = new Map();
    catSnap.forEach((d) => bump(catCount, d.data().subjectId));
    ebookSnap.forEach((d) => bump(ebookCount, d.data().subjectId));
    mcqSnap.forEach((d) => bump(mcqCount, d.data().subjectId));

    this.counts = { categories: catCount, ebooks: ebookCount, mcqs: mcqCount };
    this.subjects = subjSnap.docs
      .map((d, idx) => ({ id: d.id, order: idx + 1, enabled: true, ...d.data() }))
      .sort((a, b) => Number(a.order ?? 999) - Number(b.order ?? 999));
  }

  bindAdminEvents() {
    document.getElementById("subject-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await this.saveSubject(e.currentTarget);
    });
    document.getElementById("subject-cancel-edit")?.addEventListener("click", () => this.resetForm());
    document.getElementById("subject-search")?.addEventListener("input", (e) => this.renderAdmin(e.target.value));
  }

  bindStudentEvents() {
    document.getElementById("student-subject-search")?.addEventListener("input", (e) => {
      this.renderStudentCards(e.target.value);
    });
  }

  resetForm() {
    this.editingId = null;
    document.getElementById("subject-form")?.reset();
    document.getElementById("subject-cancel-edit")?.classList.add("hidden");
  }

  startEdit(id) {
    const s = this.subjects.find((x) => x.id === id);
    const form = document.getElementById("subject-form");
    if (!s || !form) return;
    this.editingId = id;
    form.elements.name.value = s.name || "";
    form.elements.code.value = s.code || "";
    form.elements.description.value = s.description || "";
    form.elements.order.value = s.order ?? 1;
    form.elements.enabled.checked = s.enabled !== false;
    document.getElementById("subject-cancel-edit")?.classList.remove("hidden");
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async saveSubject(form) {
    const f = form.elements;
    const name = String(f.name.value || "").trim();
    if (!name) return showToast("Subject name is required.", "warning");

    const id = this.editingId || doc(collection(db, "subjects")).id;
    const existing = this.subjects.find((x) => x.id === id) || {};
    try {
      const iconFile = f.icon?.files?.[0];
      const imageFile = f.image?.files?.[0];
      const iconUrl = iconFile ? await uploadMediaWithFallback(iconFile, `subjects/${id}/icon.jpg`, 160) : (existing.iconUrl || "");
      const imageUrl = imageFile ? await uploadMediaWithFallback(imageFile, `subjects/${id}/cover.jpg`, 700) : (existing.imageUrl || "");

      const payload = {
        name,
        code: String(f.code.value || "").trim(),
        description: String(f.description.value || "").trim(),
        order: Math.max(1, Number(f.order.value || 1)),
        enabled: Boolean(f.enabled.checked),
        iconUrl,
        imageUrl,
        updatedAt: serverTimestamp()
      };
      if (!this.editingId) payload.createdAt = serverTimestamp();

      await setDoc(doc(db, "subjects", id), payload, { merge: true });
      showToast(this.editingId ? "Subject updated." : "Subject created.", "success");
      this.resetForm();
      await this.loadData();
      this.renderAdmin();
    } catch (err) {
      console.error(err);
      showToast(err.message || "Could not save subject.", "error");
    }
  }

  async toggleEnabled(id) {
    const s = this.subjects.find((x) => x.id === id);
    if (!s) return;
    await updateDoc(doc(db, "subjects", id), { enabled: s.enabled === false, updatedAt: serverTimestamp() });
    await this.loadData();
    this.renderAdmin();
  }

  async deleteSubject(id) {
    const s = this.subjects.find((x) => x.id === id);
    const ok = await confirmDialog({
      title: "Delete Subject?",
      message: `Delete "${s?.name || id}"? Categories, e-books and MCQs that point to it are not removed.`,
      confirmText: "Delete",
      danger: true
    });
    if (!ok) return;
    await deleteDoc(doc(db, "subjects", id));
    showToast("Subject deleted.", "success");
    await this.loadData();
    this.renderAdmin();
  }

  renderAdmin(search = document.getElementById("subject-search")?.value || "") {
    const tbody = document.getElementById("subjects-tbody");
    if (!tbody) return;
    const q = String(search).trim().toLowerCase();
    const rows = this.subjects.filter((s) => !q || `${s.name || ""} ${s.code || ""}`.toLowerCase().includes(q));

    tbody.innerHTML = rows.length
      ? rows.map((s) => {
          const on = s.enabled !== false;
          return `
            <tr>
              <td>${Number(s.order ?? 0)}</td>
              <td class="subject-cell">
                ${s.iconUrl ? `<img class="avatar-sm" src="${escapeHTML(s.iconUrl)}" alt="" />` : ""}
                <div><strong>${escapeHTML(s.name)}</strong><div class="text-muted">${escapeHTML(s.code || "")}</div></div>
              </td>
              <td>${this.counts.categories.get(s.id) || 0}</td>
              <td>${this.counts.ebooks.get(s.id) || 0}</td>
              <td>${this.counts.mcqs.get(s.id) || 0}</td>
              <td><span class="badge ${on ? "status-active" : "status-inactive"}">${on ? "Enabled" : "Disabled"}</span></td>
              <td class="actions-cell">
                <button type="button" class="btn btn-ghost btn-sm subj-edit" data-id="${escapeHTML(s.id)}">Edit</button>
                <button type="button" class="btn btn-ghost btn-sm subj-toggle" data-id="${escapeHTML(s.id)}">${on ? "Disable" : "Enable"}</button>
                <button type="button" class="btn btn-danger btn-sm subj-del" data-id="${escapeHTML(s.id)}">Delete</button>
              </td>
            </tr>`;
        }).join("")
      : `<tr><td colspan="7" class="text-muted">No subjects found.</td></tr>`;

    tbody.querySelectorAll(".subj-edit").forEach((b) => b.addEventListener("click", () => this.startEdit(b.dataset.id)));
    tbody.querySelectorAll(".subj-toggle").forEach((b) => b.addEventListener("click", () => this.toggleEnabled(b.dataset.id)));
    tbody.querySelectorAll(".subj-del").forEach((b) => b.addEventListener("click", () => this.deleteSubject(b.dataset.id)));
  }

  renderStudentCards(search = document.getElementById("student-subject-search")?.value || "") {
    const grid = document.getElementById("student-subjects-grid");
    if (!grid) return;
    const q = String(search).trim().toLowerCase();
    const list = this.subjects.filter((s) => s.enabled !== false && (!q || `${s.name || ""} ${s.description || ""}`.toLowerCase().includes(q)));

    grid.innerHTML = list.length
      ? list.map((s) => `
          <article class="card subject-card">
            ${s.imageUrl ? `<img class="card-cover" src="${escapeHTML(s.imageUrl)}" alt="${escapeHTML(s.name)}" />` : ""}
            <div class="card-body">
              <h3>${escapeHTML(s.name)}</h3>
              <p class="text-muted">${escapeHTML(s.description || "")}</p>
              <small class="text-muted">${this.counts.categories.get(s.id) || 0} categories • ${this.counts.ebooks.get(s.id) || 0} e-books • ${this.counts.mcqs.get(s.id) || 0} MCQs</small>
              <div class="header-actions mt-4">
                <a class="btn btn-primary" href="./practice.html?mode=subject&subjectId=${encodeURIComponent(s.id)}">Practice</a>
                <a class="btn btn-secondary" href="./ebooks.html">E-books</a>
              </div>
            </div>
          </article>`).join("")
      : `<p class="text-muted">No subjects available yet.</p>`;
  }
}
