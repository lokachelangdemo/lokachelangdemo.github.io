# RailPrep — RRB NTPC Reasoning Website

A responsive HTML/CSS/JavaScript starter website using Firebase Authentication and Cloud Firestore. Designed to run on the Firebase **Spark (free)** plan.

## Included
- Email/password registration, sign-in and password reset
- Responsive premium dark dashboard
- Seven reasoning topics and starter text-only MCQs
- Answer feedback with explanations and tips
- Admin question creation and deletion
- Timed 10-question mini mock test
- Student stats, results history and all-time leaderboard
- Firestore security rules starter file

## 1. Create Firebase project (Spark)
1. Open the Firebase Console and create a project.
2. Keep the project on the Spark plan.
3. In Project settings, create a Web App and copy its Firebase config.
4. Open **Authentication → Sign-in method** and enable **Email/Password**.
5. Open **Firestore Database** and create a database.
6. Open `js/firebase.js` and replace all placeholder values with your web app config.

## 2. Set your admin account
1. Register your own account through the website.
2. In Firebase Console → Authentication → Users, copy your account's **UID**.
3. Replace `PASTE_YOUR_ADMIN_UID_HERE` in **both** `js/app.js` and `firestore.rules` with that exact UID.
4. Publish `firestore.rules` in Firestore → Rules.
5. Sign out and sign in again. The Admin studio navigation item should appear.

Do not make the admin role depend on a public profile field. The UID allow-list in Firestore rules is the security boundary in this starter.

## 3. Run locally
Because this project uses JavaScript modules, run it from a local web server (not by double-clicking `index.html`).
- VS Code: install/use Live Server and open `index.html`, or
- Python: run `python -m http.server 5500` from this folder and visit `http://localhost:5500`.

## 4. Publish with Firebase Hosting (Spark)
Install Firebase CLI on your computer, run `firebase login`, then `firebase init hosting` inside this folder. Choose the current folder as the public directory and do not overwrite `index.html`. Then run `firebase deploy`.

## Firestore collections
### `users/{uid}`
`uid`, `name`, `email`, `points`, `attempted`, `correct`, `createdAt`, `updatedAt`

### `questions/{questionId}`
`topic`, `difficulty`, `question`, `options` (four strings), `answer` (0–3), `explanation`, `tip`, `createdAt`, `createdBy`

### `attempts/{attemptId}`
`uid`, `name`, `type`, `correct`, `wrong`, `score`, `points`, `createdAt`

## Important security and product limitations
This is a functional learning starter, not a production anti-cheat exam platform.
- **Leaderboard integrity:** Spark-only static HTML/JS cannot securely award points. A browser can alter its own profile or submit a fake score. The supplied rules allow a student to update their own profile so the demo can run, therefore points are an honor-system competition. For a tamper-resistant leaderboard, move score calculation and point updates to a trusted backend (for example, Cloud Functions/Cloud Run with billing) or use a carefully designed server-side system.
- **Answer visibility:** The starter stores each question and its answer in the same Firestore document. Signed-in users can read the document, so a technically curious user could inspect the correct answer. For a real exam environment, separate public question data from protected answer data and use a trusted grader.
- **Admin UID:** The admin UID is hard-coded in the rules. Keep it private and replace the placeholder in both files.
- **Firestore indexes:** If Firestore asks for a composite index for the results query, follow the console link in the error and create the suggested index.
- **No file uploads:** This text-only version does not use Firebase Storage, so you can avoid Storage setup.
- **Starter questions:** Ten sample questions are included in the browser as fallback examples. They are not automatically published to Firestore. Publish questions from Admin studio to make them shared by all students.

## Suggested next upgrades
1. Separate question content from answer keys.
2. Add question editing, bulk import, and topic filters.
3. Add weekly/monthly leaderboard periods.
4. Add proper server-side scoring and anti-cheat validation.
5. Add detailed mock review and question bookmarks.
