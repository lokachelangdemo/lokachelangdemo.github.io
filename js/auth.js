import { auth, db, applyAuthPersistence, getBasePath } from "./firebase-config.js";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  collection,
  query,
  where,
  getDocs,
  serverTimestamp,
  addDoc
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { showToast } from "./utilities.js";
import { loadWebsiteSettings } from "./guards.js";

async function smallPhoto(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 300 / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.7);
}

export async function loginUser({ identifier, password, remember = true }) {
  await applyAuthPersistence(remember);
  let email = identifier.trim();

  if (!email.includes("@")) {
    const q = query(collection(db, "users"), where("username", "==", email.toLowerCase()), where("status", "==", "active"));
    const snap = await getDocs(q);
    if (snap.empty) throw new Error("No active account found for that username.");
    email = snap.docs[0].data().email;
  }

  const cred = await signInWithEmailAndPassword(auth, email, password);
  const userSnap = await getDoc(doc(db, "users", cred.user.uid));
  let userData = userSnap.data();
  if (!userSnap.exists()) {
    // Repair accounts left half-created by a failed registration
    userData = {
      uid: cred.user.uid,
      name: cred.user.displayName || "Student",
      email: cred.user.email,
      role: "student",
      status: "active",
      createdAt: serverTimestamp()
    };
    await setDoc(doc(db, "users", cred.user.uid), userData);
  }
  if (userData.status && userData.status !== "active") throw new Error("Your account is deactivated. Contact your administrator.");

  const base = getBasePath();
  window.location.replace(userData.role === "admin" ? `${base}admin/dashboard.html` : `${base}student/dashboard.html`);
}

export async function registerStudent(formData) {
  const settings = await loadWebsiteSettings().catch(() => ({}));
  if (settings.registrationEnabled === false) {
    throw new Error("New student registration is currently closed by the administrator.");
  }
  if (formData.password !== formData.confirmPassword) {
    throw new Error("Passwords do not match.");
  }

  const cred = await createUserWithEmailAndPassword(auth, formData.email.trim(), formData.password);
  let photoURL = "";

  // Photo is kept small inside Firestore, so no paid Storage plan is needed
  if (formData.photoFile) {
    photoURL = await smallPhoto(formData.photoFile).catch(() => "");
  }

  await updateProfile(cred.user, { displayName: formData.name.trim() });

  const studentCode = `STU-${Date.now().toString().slice(-6)}`;
  const userDoc = {
    uid: cred.user.uid,
    studentId: studentCode,
    name: formData.name.trim(),
    username: formData.email.split("@")[0].toLowerCase(),
    fatherName: (formData.fatherName || "").trim(),
    email: formData.email.trim().toLowerCase(),
    phone: (formData.phone || "").trim(),
    dob: formData.dob || "",
    role: "student", // Hardcoded; admin promotion never allowed from client
    photoURL,
    status: "active",
    theme: settings.defaultTheme || "light",
    createdAt: serverTimestamp(),
    totalTests: 0,
    totalPractice: 0,
    totalPoints: 0,
    totalCorrect: 0,
    totalIncorrect: 0,
    totalAttemptedQuestions: 0,
    averageAccuracy: 0,
    streakDays: 0,
    notificationPrefs: { emailAlerts: true, examReminders: true, rankUpdates: true }
  };

  await setDoc(doc(db, "users", cred.user.uid), userDoc);
  await addDoc(collection(db, "notifications"), {
    targetRole: "admin",
    type: "new_student",
    title: "New Student Registered",
    message: `${userDoc.name} (${studentCode}) joined the platform.`,
    readBy: [],
    createdAt: serverTimestamp()
  }).catch(() => {});

  showToast("Registration complete! Redirecting...", "success");
  const base = getBasePath();
  window.location.replace(`${base}student/dashboard.html`);
}

export async function resetPassword(email) {
  await sendPasswordResetEmail(auth, email.trim());
  showToast("Password reset link sent to your email.", "success");
}
