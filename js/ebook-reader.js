import { db, auth } from "./firebase-config.js";
import {
  doc,
  getDoc,
  setDoc,
  addDoc,
  deleteDoc,
  collection,
  query,
  where,
  getDocs,
  limit,
  serverTimestamp,
  increment
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { escapeHTML, showToast } from "./utilities.js";

const MIN_DWELL_MS_FOR_COMPLETION = 25000;
const COMPLETION_RATIO_THRESHOLD = 0.85;

export class EbookReaderController {
  constructor({ ebookId, settings = {} }) {
    this.ebookId = ebookId;
    this.settings = settings;
    this.ebook = null;
    this.progress = {
      status: "not_started",
      currentPage: 1,
      totalPages: 1,
      visitedPages: [],
      completedChapters: [],
      scrollPercent: 0,
      dwellTimeSec: 0,
      percentComplete: 0
    };
    this.bookmarks = new Set();
    this.sessionStartMs = Date.now();
    this.dwellTimer = null;
    this.saveTimer = null;
    this.zoom = 1;
    this.connectedMcqCount = 0;
  }

  get progressDocId() {
    const uid = auth.currentUser?.uid;
    return uid ? `${uid}_${this.ebookId}` : null;
  }

  async init() {
    const uid = auth.currentUser?.uid;
    if (!uid || !this.ebookId) {
      showToast("Missing user or e-book identifier.", "error");
      return;
    }

    const ebookSnap = await getDoc(doc(db, "ebooks", this.ebookId));
    if (!ebookSnap.exists()) {
      showToast("E-book not found.", "error");
      return;
    }
    this.ebook = { id: ebookSnap.id, ...ebookSnap.data() };

    const [progSnap, bmSnap, mcqCountSnap] = await Promise.all([
      getDoc(doc(db, "readingProgress", this.progressDocId)),
      getDocs(query(collection(db, "bookmarks"), where("uid", "==", uid), where("ebookId", "==", this.ebookId), limit(100))),
      getDocs(query(collection(db, "mcqs"), where("ebookId", "==", this.ebookId), where("status", "==", "published"), limit(200)))
    ]);

    if (progSnap.exists()) {
      this.progress = { ...this.progress, ...progSnap.data() };
    }
    bmSnap.forEach((d) => {
      const data = d.data();
      if (data.targetKey) this.bookmarks.add(data.targetKey);
    });
    this.connectedMcqCount = mcqCountSnap.size;

    this.bindUI();
    this.renderEbook();
    this.startTracking();
    await this.persistProgress(true);
  }

  computeMeaningfulProgress() {
    const totalPages = Math.max(1, Number(this.progress.totalPages || this.ebook?.totalPages || 1));
    const visitedCount = new Set(this.progress.visitedPages || []).size;
    const pageRatio = Math.min(1, visitedCount / totalPages);
    const scrollRatio = Math.min(1, Number(this.progress.scrollPercent || 0) / 100);

    const chapters = Array.isArray(this.ebook?.chapters) ? this.ebook.chapters : [];
    const chapterRatio = chapters.length
      ? Math.min(1, new Set(this.progress.completedChapters || []).size / chapters.length)
      : Math.max(pageRatio, scrollRatio);

    const effectiveRatio = chapters.length ? chapterRatio : Math.max(pageRatio, scrollRatio);
    const dwellMs = (this.progress.dwellTimeSec || 0) * 1000 + (Date.now() - this.sessionStartMs);

    const percentComplete = Math.round(effectiveRatio * 100);
    const isCompleted =
      this.progress.status === "completed" ||
      (effectiveRatio >= COMPLETION_RATIO_THRESHOLD && dwellMs >= MIN_DWELL_MS_FOR_COMPLETION);

    let status = "reading";
    if (isCompleted) status = "completed";
    else if (percentComplete === 0 && dwellMs < 3000) status = "not_started";

    return { percentComplete, status, isCompleted };
  }

  bindUI() {
    const container = document.getElementById("reader-content-scroll");
    container?.addEventListener("scroll", () => {
      const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight);
      const pct = Math.round((container.scrollTop / maxScroll) * 100);
      this.progress.scrollPercent = Math.max(this.progress.scrollPercent || 0, pct);
      this.updateProgressBar();
      this.scheduleSave();
    });

    document.getElementById("prev-page-btn")?.addEventListener("click", () => this.goToPage(this.progress.currentPage - 1));
    document.getElementById("next-page-btn")?.addEventListener("click", () => this.goToPage(this.progress.currentPage + 1));

    document.getElementById("zoom-in-btn")?.addEventListener("click", () => this.setZoom(this.zoom + 0.15));
    document.getElementById("zoom-out-btn")?.addEventListener("click", () => this.setZoom(this.zoom - 0.15));

    document.getElementById("fullscreen-reader-btn")?.addEventListener("click", () => {
      const stage = document.getElementById("reader-stage") || document.documentElement;
      if (!document.fullscreenElement) stage.requestFullscreen?.().catch(() => {});
      else document.exitFullscreen?.().catch(() => {});
    });

    document.getElementById("bookmark-page-btn")?.addEventListener("click", () => this.toggleBookmark(`page:${this.progress.currentPage}`));
    document.getElementById("mark-chapter-btn")?.addEventListener("click", () => this.completeCurrentChapter());
    document.getElementById("reader-search-input")?.addEventListener("input", (e) => this.searchText(e.target.value));
    document.getElementById("start-practice-btn")?.addEventListener("click", () => this.launchReadToPractice());

    window.addEventListener("beforeunload", () => {
      this.flushDwell();
      this.persistProgress(true);
    });
  }

  renderEbook() {
    const titleEl = document.getElementById("ebook-title");
    const metaEl = document.getElementById("ebook-meta");
    if (titleEl) titleEl.textContent = this.ebook.title || "E-book Reader";
    if (metaEl) {
      metaEl.textContent = `${this.ebook.author || "Faculty"} • ${this.ebook.difficulty || "General"} • ${this.connectedMcqCount} linked MCQs`;
    }

    const totalPages = Math.max(1, Number(this.ebook.totalPages || 1));
    this.progress.totalPages = totalPages;
    const startPage = Math.min(totalPages, Math.max(1, Number(this.progress.currentPage || 1)));
    this.goToPage(startPage, false);
    this.renderChapters();
    this.updateProgressBar();