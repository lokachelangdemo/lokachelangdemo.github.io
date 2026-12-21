import { auth, db, storage, applyAuthPersistence, getBasePath } from "./firebase-config.js";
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
import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-storage.js";
import { compressImageFile, showToast } from "./utilities.js";
import { loadWebsiteSettings } from "./guards.js";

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
  if (!userSnap.exists()) throw new Error("Account profile is missing.");
  const userData = userSnap.data();
  if (userData.status !== "active") throw new Error("Your account is deactivated. Contact your administrator.");

  const base = getBasePath();
  window.location.replace(userData.role === "admin" ? `${base}admin/dashboard.html` : `${base}student/dashboard.html`);
}

export async function registerStudent(formData) {
  const settings = await loadWebsiteSettings();
  if (settings.registrationEnabled === false) {
    throw new Error("New student registration is currently closed by the administrator.");
  }
  if (formData.password !== formData.confirmPassword) {
    throw new Error("Passwords do not match.");
  }

  const cred = await createUserWithEmailAndPassword(auth, formData.email.trim(), formData.password);
  let photoURL = "";

  if (formData.photoFile) {
    const compressed = await compressImageFile(formData.photoFile, 400, 0.75);
    const storageRef = ref(storage, `avatars/${cred.user.uid}.jpg`);
    await uploadBytes(storageRef, compressed);
    photoURL = await getDownloadURL(storageRef);
  }

  await updateProfile(cred.user, { displayName: formData.name.trim(), photoURL });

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