import { db, auth } from "./firebase-config.js";
import {
  collection,
  getDocs,
  query,
  where,
  orderBy,
  limit
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { escapeHTML, showToast } from "./utilities.js";

function cutoffDate(scope) {
  const now = Date.now();
  if (scope === "weekly") return new Date(now - 7 * 24 * 60 * 60 * 1000);
  if (scope === "monthly") return new Date(now - 30 * 24 * 60 * 60 * 1000);
  return null;
}

function toDate(ts) {
  if (!ts) return null;
  if (typeof ts.toDate === "function") return ts.toDate();
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function rankStudents(entries) {
  return [...entries]
    .sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
      if (b.testsCompleted !== a.testsCompleted) return b.testsCompleted - a.testsCompleted;
      return (a.name || "").localeCompare(b.name || "");
    })
    .map((row, idx) => ({ ...row, rank: idx + 1 }));
}

export class LeaderboardController {
  constructor({ isAdmin = false, settings = {} } = {}) {
    this.isAdmin = isAdmin;
    this.settings = settings;
    this.users = [];
    this.subjects = new Map();
    this.scope = "overall";
    this.subjectId = "";
  }

  async init() {
    const disabledBanner = document.getElementById("leaderboard-disabled-banner");
    if (!this.isAdmin && this.settings.leaderboardEnabled === false) {
      disabledBanner?.classList.remove("hidden");
      document.getElementById("leaderboard-table-wrap")?.classList.add("hidden");
      return;
    }

    const [usersSnap, subjSnap] = await Promise.all([
      getDocs(query(collection(db, "users"), where("role", "==", "student"), where("status", "==", "active"), limit(250))),
      getDocs(query(collection(db, "subjects"), limit(100)))
    ]);

    this.users = usersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    subjSnap.forEach((d) => this.subjects.set(d.id, d.data().name || d.id));

    const subjSelect = document.getElementById("lb-subject-filter");
    if (subjSelect) {
      subjSelect.innerHTML = `<option value="">All Subjects</option>`
        + [...this.subjects.entries()].map(([id, name]) => `<option value="${escapeHTML(id)}">${escapeHTML(name)}</option>`).join("");
      subjSelect.addEventListener("change", (e) => {
        this.subjectId = e.target.value;
        this.render();
      });
    }

    document.querySelectorAll("[data-lb-scope]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-lb-scope]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        this.scope = btn.dataset.lbScope || "overall";
        this.render();
      });
    });

    await this.render();
  }

  async buildEntries() {
    const baseByUid = new Map(
      this.users.map((u) => {
        const correct = Number(u.totalCorrect || 0);
        const incorrect = Number(u.totalIncorrect || 0);
        const attempted = correct + incorrect;
        return [
          u.id,
          {
            uid: u.id,
            name: u.name || u.email || "Student",
            photoURL: u.photoURL || "../assets/images/default-avatar.png",
            totalPoints: Number(u.totalPoints || 0),
            accuracy: attempted > 0 ? Number(((correct / attempted) * 100).toFixed(1)) : Number(u.averageAccuracy || 0),
            testsCompleted: Number(u.totalTests || 0),
            totalScore: Number(u.totalPoints || 0)
          }
        ];
      })
    );

    if (this.scope === "overall" && !this.subjectId) {
      return rankStudents([...baseByUid.values()]);
    }

    const stats = new Map(
      this.users.map((u) => [
        u.id,
        {
          uid: u.id,
          name: u.name || u.email || "Student",
          photoURL: u.photoURL || "../assets/images/default-avatar.png",
          totalPoints: 0,
          totalScore: 0,
          correct: 0,
          incorrect: 0,
          testsCompleted: 0,
          accuracy: 0
        }
      ])
    );

    const cutoff = cutoffDate(this.scope);
    const includeTests = this.scope !== "practice";
    const includePractice = this.scope === "practice";

    const fetches = [];
    if (includeTests) {
      fetches.push(getDocs(query(collection(db, "testAttempts"), orderBy("submittedAt", "desc"), limit(400))));
    }
    if (includePractice) {
      fetches.push(getDocs(query(collection(db, "practiceAttempts"), limit(400))));
    }

    const snaps = await Promise.all(fetches);
    snaps.forEach((snap, idx) => {
      const isPracticeSnap = !includeTests || idx === 1;
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        const entry = stats.get(d.uid);
        if (!entry) return;
        const dt = toDate(d.submittedAt || d.createdAt);
        if (cutoff && (!dt || dt < cutoff)) return;

        if (this.subjectId && d.subjectBreakdown?.[this.subjectId]) {
          const sb = d.subjectBreakdown[this.subjectId];
          entry.correct += Number(sb.correct || 0);
          entry.incorrect += Math.max(0, Number(sb.total || 0) - Number(sb.correct || 0));
          entry.totalScore += Number(sb.score ?? sb.correct ?? 0);
          entry.totalPoints += Number(sb.score ?? sb.correct ?? 0);
          entry.testsCompleted += 1;
        } else if (!this.subjectId) {
          const pts = isPracticeSnap ? Number(d.marksEarned ?? d.correct ?? 0) : Number(d.score ?? 0);
          entry.correct += Number(d.correct || 0);
          entry.incorrect += Number(d.incorrect || 0);
          entry.totalScore += pts;
          entry.totalPoints += Math.max(0, pts);
          entry.testsCompleted += 1;
        }
      });
    });

    const finalized = [...stats.values()].map((e) => {
      const attempted = e.correct + e.incorrect;
      return {
        ...e,
        totalPoints: Number(e.totalPoints.toFixed(2)),
        totalScore: Number(e.totalScore.toFixed(2)),
        accuracy: attempted > 0 ? Number(((e.correct / attempted) * 100).toFixed(1)) : 0
      };
    });

    return rankStudents(finalized);
  }

  async render() {
    try {
      const ranked = await this.buildEntries();
      const currentUid = auth.currentUser?.uid;
      const tbody = document.getElementById("leaderboard-tbody");
      const nearbyEl = document.getElementById("nearby-competitors");

      if (tbody) {
        tbody.innerHTML = ranked.length
          ? ranked.map((r) => `
              <tr class="${r.uid === currentUid ? "highlight-row" : ""}">
                <td><strong>#${r.rank}</strong></td>
                <td class="student-cell">
                  <img src="${escapeHTML(r.photoURL)}" alt="" class="avatar-sm" />
                  <span>${escapeHTML(r.name)}</span>
                </td>
                <td>${r.totalScore.toFixed(2)}</td>
                <td>${r.accuracy.toFixed(1)}%</td>
                <td>${r.testsCompleted}</td>
                <td><strong>${r.totalPoints.toFixed(2)}</strong></td>
              </tr>
            `).join("")
          : `<tr><td colspan="6" class="text-muted">No rankings available for this filter.</td></tr>`;
      }

      if (nearbyEl && currentUid) {
        const idx = ranked.findIndex((r) => r.uid === currentUid);
        if (idx >= 0) {
          const slice = ranked.slice(Math.max(0, idx - 2), Math.min(ranked.length, idx + 3));
          nearbyEl.innerHTML = slice.map((r) => `
            <div class="nearby-chip ${r.uid === currentUid ? "current" : ""}">
              #${r.rank} ${escapeHTML(r.name)} (${r.totalPoints.toFixed(1)} pts, ${r.accuracy}%)
            </div>
          `).join("");
        } else {
          nearbyEl.innerHTML = `<span class="text-muted">Complete a test to appear in nearby standings.</span>`;
        }
      }
    } catch (err) {
      console.error(err);
      showToast("Failed to compute leaderboard.", "error");
    }
  }
}