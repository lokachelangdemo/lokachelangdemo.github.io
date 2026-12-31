# ExamCraft repair report

## Scope inspected
- Static HTML pages for login, registration, admin, and student workflows.
- All JavaScript modules under `js/` and inline ES-module scripts in HTML.
- Firebase configuration, deployment manifest, and Firestore index definitions.
- Existing database collection names and client-side read/write operations.

## Verified findings and changes
1. **Missing Firestore rules file (critical):** `firebase.json` referenced `firestore.rules`, but the ZIP did not contain that file. Added a deny-by-default ruleset covering the collections used by the application.
2. **Missing Firebase project alias:** the README claimed `.firebaserc` existed, but it was absent. Added `.firebaserc` for the configured project `lo-kachelang`.
3. **Announcement query/rules mismatch:** student dashboard queried announcements without filtering published documents. Added `status == published` to the query so it aligns with the rules.
4. **Profile update compatibility:** the student profile/settings pages update fields such as `targetExam`, `dailyGoalMin`, `bio`, and `updatedAt`. The rules allow these self-service fields while continuing to protect role, status, and score aggregates.
5. **Syntax and local import checks:** all standalone JS modules and inline HTML module scripts passed Node syntax checks. All relative JS imports referenced by HTML and JS files resolve to files present in the project.
6. **Storage review:** the app initializes Firebase Storage but does not currently upload or download through the Storage SDK. Profile photos are compressed into data URLs and stored in Firestore. No Storage rules file was added because there is no Storage-backed feature to authorize in this source tree.

## Important security/architecture blocker
The current `ExamEngine` grades in the browser by reading `mcqSolutions`, then writes `testAttempts`, `leaderboard`, and score counters in `users`. Browser code and client-submitted scores are not trustworthy. Firestore Security Rules cannot securely prove that an arbitrary submitted score matches the answer key for a variable-length test.

The new rules therefore:
- deny students access to `mcqSolutions`;
- deny student writes to `leaderboard` and aggregate score fields;
- deny student creation of scored `testAttempts`;
- permit admins to manage these protected records.

**Consequence:** the current browser-only exam grading/submission and practice answer-checking paths will not work under these secure rules until grading is moved to a trusted backend (for example, a callable HTTPS function or other server that reads answer keys and writes verified results). That normally requires enabling Firebase billing (Blaze) for Cloud Functions. Do not weaken these rules to make browser grading appear to work; that would allow answer-key extraction and score/leaderboard manipulation.

## Live verification not performed
No Firebase Console access, service-account credentials, or running Emulator Suite was supplied. Therefore live Authentication, database permissions, Storage, deployment, and end-to-end user flows cannot be verified from this ZIP alone. The Firebase web config is present in the source (normal for web apps), but its project/API-key restrictions and enabled products must be checked in the Firebase Console.

## Deployment
From the project root:
```bash
npm install -g firebase-tools
firebase login
firebase use lo-kachelang
firebase deploy --only firestore:rules,firestore:indexes
```
Alternatively, paste `firestore.rules` into Firebase Console → Firestore Database → Rules and publish. Use the Emulator Suite before production rollout if possible.

## Manual steps before production
1. Confirm `lo-kachelang` is the intended Firebase project.
2. Ensure Authentication Email/Password is enabled and the GitHub Pages hostname is an authorized domain.
3. Create/promote the first admin manually in Firestore (`users/{uid}.role = "admin"`) using a trusted console session.
4. Add a trusted server-side grading endpoint; update `ExamEngine` and practice answer checking to call it. The server must verify test publication, question membership, answer keys, duplicate submissions, and calculate all scores/leaderboard aggregates.
5. Migrate any legacy `correctOption` or `explanation` fields out of public `mcqs` documents into `mcqSolutions` before students can read those questions. Firestore rules cannot hide individual fields from a readable document.
6. If Firebase Storage is added later, implement and deploy `storage.rules` and move photo/PDF files out of Firestore data URLs.
