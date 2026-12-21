import { db, storage } from "./firebase-config.js";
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
    const [subjSnap, catSnap, ebookSnap, mcqSnap] = await Promise.all([
      getDocs(query(collection(db, "subjects"), orderBy("order", "asc"), limit(200))),
      getDocs(query(collection(db, "categories"), limit(500))),
      getDocs(query(collection(db, "ebooks"), limit(400))),
      getDocs(query(collection(db, "mcqs"), limit(1000)))
    ]);

    const catCount = new Map();
    const ebookCount = new Map();
    const mcqCount = new Map();
    const bump = (map, id) => id && map.set(id, (map.get(id) || 0) + 1);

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
  }

  async saveSubject(form) {
    const f = form.elements;
    const name = String(f.name.value || "").trim();
    if (!name) return showToast("Subject name is required.", "warning");

    const id = this.editingId || doc(collection(db, "subjects