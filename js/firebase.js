// 1) Create a Firebase project on the Spark (free) plan.
// 2) Add a Web App in Project settings and paste its config below.
// 3) Enable Authentication > Email/Password and create a Cloud Firestore database.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
 apiKey: "AIzaSyAyBFnxao7vTRoQhqRsGxIYUuDO8RhxEWg",
  authDomain: "lo-kachelang.firebaseapp.com",
  projectId: "lo-kachelang",
  storageBucket: "lo-kachelang.firebasestorage.app",
  messagingSenderId: "601609226207",
  appId: "1:601609226207:web:858e9248ca135acf2d666a",
  measurementId: "G-G83F4JFL3K"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
