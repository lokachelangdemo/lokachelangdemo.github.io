import { db } from "./firebase-config.js";
import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { confirmDialog, escapeHTML, showToast } from "./utilities.js";

function toDate(ts) {
  if (!ts) return null;
  if (typeof ts.toDate === "function") return ts.toDate();
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatDateInput(date) {
  if (!date) return "";
  return date.toISOString().slice(0, 10);
}

export class StudentManagementController {
  constructor() {
    this.students = [];
    this.filtered = [];
    this.subjects = new Map();
    this.page = 1;
    this.pageSize = 10;
    this.selectedIds = new Set();
    this.activeStudentId = null;
  }

  async init() {
    await this.loadData();
    this.bindEvents();
    this.render();
  }

  async loadData() {
    const [usersSnap, subjSnap] = await Promise.all([
      getDocs(query(collection(db, "users"), where("role", "==", "student"), orderBy("createdAt", "desc"), limit(400))),
      getDocs(query(collection(db, "subjects"), limit(200)))
    ]);

    this.subjects = new Map(subjSnap.docs.map((d) => [d.id, d.data().name || d.id]));
    const raw = usersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    // Compute rank using points -> accuracy -> completed tests tie-breakers
    const ranked = [...raw].sort((a, b) => {
      const ptsDiff = Number(b.totalPoints || 0) - Number(a.totalPoints || 0);
      if (ptsDiff !== 0) return ptsDiff;
      const accDiff = Number(b.averageAccuracy || 0) - Number(a.averageAccuracy || 0);
      if (accDiff !== 0) return accDiff;
      return Number(b.totalTests || 0) - Number(a.totalTests || 0);
    });
    const rankMap = new Map(ranked.map((u, idx) => [u.id, idx + 1]));

    this.students = raw.map((u) => ({ ...u, rank: rankMap.get(u.id) || 0 }));
    this.applyFilters();
  }

  bindEvents() {
    const rerender = () => {
      this.page = 1;
      this.applyFilters();