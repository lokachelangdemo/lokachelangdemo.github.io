import { db, auth } from "./firebase-config.js";
import {
  collection,
  getDocs,
  addDoc,
  doc,
  updateDoc,
  query,
  where,
  orderBy,
  limit,
  arrayUnion,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { escapeHTML, showToast } from "./utilities.js";

function toRelativeTime(ts) {
  if (!ts) return "Just now";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (Number.isNaN(d.getTime())) return "Just now";
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return d.toLocaleDateString();
}

export class NotificationCenter {
  constructor({ role = "student", maxItems = 30 } = {}) {
    this.role = role;
    this.maxItems = maxItems;
    this.items = [];
  }

  async init() {
    const uid = auth.currentUser?.uid;
    if (!uid) return;

    await this.refresh();
    this.bindEvents();
  }

  async refresh() {
    const uid = auth.currentUser?.uid;
    if (!uid) return;

    const q = query(
      collection(db, "notifications"),
      where("targetRole", "==", this.role),
      orderBy("createdAt", "desc"),
      limit(this.maxItems)
    );
    const snap = await getDocs(q);
    this.items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((n) => !n.targetUid || n.targetUid === uid);

    this.renderBadge(uid);
    this.renderPanel(uid);
  }

  unreadCount(uid) {
    return this.items.filter((n) => !(Array.isArray(n.readBy) && n.readBy.includes(uid))).length;
  }

  renderBadge(uid) {
    const badge = document.getElementById("notif-count");
    if (!badge) return;
    const unread = this.unreadCount(uid);
    badge.textContent = String(unread);
    badge.classList.toggle("hidden", unread === 0);
  }

  renderPanel(uid) {
    const panel = document.getElementById("notifications-panel");
    if (!panel) return;

    if (!this.items.length) {
      panel.innerHTML = `<div class="notif-empty text-muted">No notifications yet.</div>`;
      return;
    }

    panel.innerHTML = `
      <div class="notif-toolbar">
        <strong>Notifications</strong>
        <button type="button" class="btn btn-ghost btn-sm" id="mark-all-read-btn">Mark all read</button>
      </div>
      <ul class="notif-list">
        ${this.items.map((n) => {
          const isRead = Array.isArray(n.readBy) && n.readBy.includes(uid);
          return `
            <li class="notif-item ${isRead ? "read" : "unread"}" data-notif-id="${escapeHTML(n.id)}">
              <div class="notif-head">
                <span class="badge">${escapeHTML(n.type || "update")}</span>
                <small class="text-muted">${escapeHTML(toRelativeTime(n.createdAt))}</small>
              </div>
              <strong>${escapeHTML(n.title || "Notification")}</strong>
              <p class="text-muted">${escapeHTML(n.message || "")}</p>
              ${!isRead ? `<button type="button" class="link notif-mark-read" data-id="${escapeHTML(n.id)}">Mark as read</button>` : ""}
            </li>
          `;
        }).join("")}
      </ul>
    `;

    panel.querySelectorAll(".notif-mark-read").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.markAsRead(btn.dataset.id);
      });
    });

    document.getElementById("mark-all-read-btn")?.addEventListener("click", () => this.markAllAsRead());
  }

  bindEvents() {
    const btn = document.getElementById("notif-btn");
    const panel = document.getElementById("notifications-panel");
    btn?.addEventListener("click", async (e) => {
      e.stopPropagation();
      panel?.classList.toggle("open");
      if (panel?.classList.contains("open")) await this.refresh();
    });

    document.addEventListener("click", (e) => {
      if (panel && !panel.contains(e.target) && e.target !== btn) {
        panel.classList.remove("open");
      }
    });
  }

  async markAsRead(notifId) {
    const uid = auth.currentUser?.uid;
    if (!uid || !notifId) return;
    try {
      await updateDoc(doc(db, "notifications", notifId), {
        readBy: arrayUnion(uid)
      });
      const target = this.items.find((n) => n.id === notifId);
      if (target) target.readBy = [...new Set([...(target.readBy || []), uid])];
      this.renderBadge(uid);
      this.renderPanel(uid);
    } catch (err) {
      console.error(err);
      showToast("Failed to update notification state.", "error");
    }
  }

  async markAllAsRead() {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    const unreadItems = this.items.filter((n) => !(Array.isArray(n.readBy) && n.readBy.includes(uid)));
    if (!unreadItems.length) return;
    try {
      await Promise.all(
        unreadItems.map((n) => updateDoc(doc(db, "notifications", n.id), { readBy: arrayUnion(uid) }))
      );
      unreadItems.forEach((n) => {
        n.readBy = [...new Set([...(n.readBy || []), uid])];
      });
      this.renderBadge(uid);
      this.renderPanel(uid);
      showToast("All notifications marked as read.", "success");
    } catch (err) {
      console.error(err);
      showToast("Could not mark all notifications as read.", "error");
    }
  }
}

export async function emitStudentNotification({ type, title, message, targetUid = null }) {
  await addDoc(collection(db, "notifications"), {
    targetRole: "student",
    targetUid,
    type,
    title,
    message,
    readBy: [],
    createdAt: serverTimestamp()
  });
}