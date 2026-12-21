import { db } from "./firebase-config.js";
import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { confirmDialog, escapeHTML, showToast } from "./utilities.js";
import { exportMCQsToExcel } from "./excel-import-export.js";

export class MCQManagementController {
  constructor() {
    this.mcqs = [];
    this.filtered = [];
    this.subjects = new Map();
    this.categories = new Map();
    this.ebooks = new Map();
    this.selectedIds = new Set();
    this.page = 1;
    this.pageSize = 15;
    this.editingId = null;
  }

  async init() {
    await this.loadCatalogsAndMcqs();
    this.populateSelects();
    this.bindEvents();
    this.render();
  }

  async loadCatalogsAndMcqs() {
    const [subjSnap, catSnap, ebookSnap, mcqSnap] = await Promise.all([
      getDocs(query(collection(db, "subjects"), limit(200))),
      getDocs(query(collection(db, "categories"), limit(400))),
      getDocs(query(collection(db, "ebooks"), limit(300))),
      getDocs(query(collection(db, "mcqs"), orderBy("createdAt", "desc"), limit(500)))
    ]);

    this.subjects = new Map(subjSnap.docs.map((d) => [d.id, d.data().name || d.id]));
    this.categories = new Map(catSnap.docs.map((d) => [d.id, d.data().name || d.id]));
    this.ebooks = new Map(ebookSnap.docs.map((d) => [d.id, d.data().title || d.id]));
    this.mcqs = mcqSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    this.applyFilters();
  }

  populateSelects() {
    const fill = (id, map, placeholder) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.innerHTML = `<option value="">${escapeHTML(placeholder)}</option>`
        + [...map.entries()].map(([k, v]) => `<option value="${escapeHTML(k)}">${escapeHTML(v)}</option>`).join("");
    };
    fill("mcq-filter-subject", this.subjects, "All Subjects");
    fill("mcq-filter-category", this.categories, "All Categories");
    fill("mcq-filter-ebook", this.ebooks, "All E-books");
    fill("mcq-form-subject", this.subjects, "Select Subject");
    fill("mcq-form-category", this.categories, "Select Category");
    fill("mcq-form-ebook", this.ebooks, "None (Optional)");
  }

  bindEvents() {
    const resetAndRender = () => {
      this.page = 1;
      this.applyFilters();
      this.render();
    };

    ["mcq-search", "mcq-filter-subject", "mcq-filter-category", "mcq-filter-difficulty", "mcq-filter-ebook"].forEach((id) => {
      document.getElementById(id)?.addEventListener(id === "mcq-search" ? "input" : "change", resetAndRender);
    });

    document.getElementById("mcq-page-size")?.addEventListener("change", (e) => {
      this.pageSize = Math.max(5, Number(e.target.value || 15));
      this.page = 1;
      this.render();
    });
    document.getElementById("mcq-prev-page")?.addEventListener("click", () => {
      if (this.page > 1) { this.page -= 1; this.render(); }
    });
    document.getElementById("mcq-next-page")?.addEventListener("click", () => {
      const totalPages = Math.max(1, Math.ceil(this.filtered.length / this.pageSize));
      if (this.page < totalPages) { this.page += 1; this.render(); }
    });

    document.getElementById("mcq-select-all")?.addEventListener("change", (e) => {
      this.getPageItems().forEach((m) => (e.target.checked ? this.selectedIds.add(m.id) : this.selectedIds.delete(m.id)));
      this.render();
    });

    document.getElementById("mcq-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await this.saveMCQ(e.currentTarget);
    });
    document.getElementById("mcq-cancel-edit")?.addEventListener("click", () => this.resetForm());

    document.getElementById("mcq-bulk-delete")?.addEventListener("click", () => this.bulkDelete());
    document.getElementById("mcq-bulk-edit-apply")?.addEventListener("click", () => this.bulkEdit());
    document.getElementById("mcq-export-selected")?.addEventListener("click", () => this.exportRows(true));
    document.getElementById("mcq-export-filtered")?.addEventListener("click", () => this.exportRows(false));
  }

  applyFilters() {
    const q = (document.getElementById("mcq-search")?.value || "").trim().toLowerCase();
    const subjectId = document.getElementById("mcq-filter-subject")?.value || "";
    const categoryId = document.getElementById("mcq-filter-category")?.value || "";
    const difficulty = document.getElementById("mcq-filter-difficulty")?.value || "";
    const ebookId = document.getElementById("mcq-filter-ebook")?.value || "";

    this.filtered = this.mcqs.filter((m) => {
      if (subjectId && m.subjectId !== subjectId) return false;
      if (categoryId && m.categoryId !== categoryId) return false;
      if (difficulty && (m.difficulty || "").toLowerCase() !== difficulty) return false;
      if (ebookId && m.ebookId !== ebookId) return false;
      if (q && !(m.question || "").toLowerCase().includes(q) && !(m.chapter || "").toLowerCase().includes(q)) return false;
      return true;
    });
  }

  getPageItems() {
    const start = (this.page - 1) * this.pageSize;
    return this.filtered.slice(start, start