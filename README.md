# ExamCraft Academy — student learning platform

Static site (HTML + CSS + vanilla JS modules) for GitHub Pages, with Firebase Authentication and Cloud Firestore as the backend. It runs on the free **Spark** plan: no Cloud Functions, no paid Storage.

## 1. Firebase setup (once)

1. **Authentication → Sign-in method:** enable **Email/Password** and **Google**.
2. **Authentication → Settings → Authorized domains:** add `YOUR-USERNAME.github.io` (and `localhost` for testing).
3. **Firestore Database → Create database** (production mode).
4. Publish the rules and indexes. Either paste `firestore.rules` into *Firestore → Rules*, or with the Firebase CLI:
   ```
   npm i -g firebase-tools
   firebase login
   firebase deploy --only firestore
   ```
   (`.firebaserc` points at project `lo-kachelang`; change it if your project ID differs, and update `js/firebase-config.js`.)
5. If a page ever shows a "query requires an index" error in the browser console, open the link in the message and click **Create index**.

## 2. Create the first admin

Rules stop anyone from promoting themselves, so do this by hand once:

1. Open the site and **register** a normal account.
2. In the Firebase console go to **Firestore → users → (your uid)** and change the field `role` from `student` to `admin`.
3. Sign out and back in. You now land on `/admin/dashboard.html`.

Later admins can be promoted from **Admin → Students → Make Admin**.

## 3. Deploy to GitHub Pages

1. Push the contents of this folder to the repository root (the `index.html` must be at the root).
2. **Settings → Pages →** deploy from branch `main`, folder `/ (root)`.
3. Open `https://YOUR-USERNAME.github.io/REPO/`. All paths are relative, so a project sub-path works.
4. After every deploy that changes JS/CSS/HTML, bump `CACHE_VERSION` in `sw.js` so returning visitors get the new files.

## 4. Typical admin workflow

Subjects → Categories → MCQs (or **Excel Import**) → E-books (link MCQs) → Mock Tests → publish. Students then see them on their dashboard.

MCQs created before this version stored the answer on the public question. Open **Admin → MCQs → Convert legacy MCQs** once to move answers into the protected `mcqSolutions` collection.

## 5. Data model

| Collection | Purpose |
|---|---|
| `users/{uid}` | profile, role (`student`/`admin`), status (`active`/`inactive`), running totals |
| `subjects`, `categories`, `ebooks` | catalog |
| `mcqs/{id}` | public question: `options: {A,B,C,D}`, `status` |
| `mcqSolutions/{id}` | `correctAnswer`, `explanation` (admin write, signed-in read) |
| `mockTests/{id}` | test config, `questionIds`, `availability`, schedule |
| `testAttempts/{uid_examId}` | one submitted attempt per student per test |
| `leaderboard/{uid}` | ranking fields only (no email/phone) |
| `readingProgress/{uid_ebookId}` | e-book progress |
| `notifications`, `announcements` | in-app messages |
| `websiteSettings/global` | site name, theme, registration/leaderboard switches |

## 6. Known limits (free plan)

- **Grading happens in the browser.** A determined student could read answers or submit a forged score. Fixing this needs Cloud Functions (paid Blaze plan). Treat results as practice feedback, not as proctored exams.
- **One attempt per student per test.** To allow a retake, an admin deletes the attempt in **Admin → Results**.
- **Quotas:** Spark allows 50,000 document reads/day. Admin pages (Students, Results, Dashboard) read several hundred documents per visit, so avoid leaving them open on auto-refresh with many students.
- **Images:** uploads try Firebase Storage first and fall back to small inline images if Storage is unavailable. Prefer external PDF URLs for e-books.
- **Deleting a student** only deactivates the account (Firebase Auth users cannot be deleted from the browser). Use Authentication in the console to remove the login itself.

## 7. Project layout

```
index.html            redirects to login.html
login.html            sign in / create account / Google
register.html         full registration form
forgot-password.html  password reset
sw.js, manifest.webmanifest, assets/
css/                  global, themes, dashboard, admin, student, responsive
js/                   firebase-config, auth, guards, utilities, notifications,
                      admin-dashboard, student-dashboard, subjects, categories,
                      ebooks, mock-tests, exam-engine, sw-register
admin/                dashboard, students, subjects, categories, ebooks, mcqs,
                      import-export, mock-tests, results, leaderboard, settings
student/              dashboard, subjects, ebooks, reader, practice, mock-tests,
                      exam, results, leaderboard, profile, settings
firestore.rules, firestore.indexes.json, firebase.json, .firebaserc
```


## Repair and security notes

See [REPAIR-REPORT.md](./REPAIR-REPORT.md) for the source inspection, new Firestore rules, deployment steps, and the browser-grading security limitation. The secure rules intentionally block client-side scored test submissions until grading is moved to a trusted backend; do not loosen answer-key or score protections to bypass this.
