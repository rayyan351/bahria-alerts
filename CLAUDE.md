# Bahria Alerts: context for Claude Code

Read this first. It is the handoff from the chat where this project was planned and built (14 to 15 Nov 2026).
The full design lives in the doc "Bahria Alerts — Discovery & Architecture" (in the owner's Claude artifacts).

## Working in this repo

- Use `pnpm` (not npm). Development happens on Windows: give PowerShell-friendly commands (`copy`, `\` paths).
- Clean architecture and a professional folder structure; test every failure scenario; care about design.
- Say plainly when something is a guess or unverified.

## The product

Bahria's LMS (assignments, lecture notes, quizzes) and CMS (attendance, results) send **no notifications**.
Bahria Alerts checks them on a schedule and emails students when something changes: new assignments, deadline changes and extensions, re-uploaded files, released solutions, new lecture files, 24 h and 3 h deadline reminders, plus attendance and result alerts for the owner only.

## Non-negotiable rules

1. **Read-only.** The only form ever submitted is the CMS sign-in. Never automate the teacher-evaluation surveys or anything else. The owner asked once; we decided against it (fake evaluations of real teachers, and it would turn a read-only helper into something the university could call misuse). The tool only detects the survey lock and notifies.
2. **Polite to the portal.** At least 1.2 s between requests (accounts are visited one at a time), the login POST is never retried, and each account pauses after 2 wrong-password answers.
3. **No alerts from bad data.** A failed fetch sends nothing. A changed page layout throws `LAYOUT_CHANGED`, which stops that page only and emails the admin.
4. **Privacy.** Personal fields (submission state, marks) live under `personal` on parsed rows and never reach class-wide alerts or shared DB rows. Submission state goes to `item_status`, per student. LMS download keys contain the viewer's student id: keep only the file name. No secrets in logs; use `redactUrl()`. Logs label accounts `owner` or `acct:<user id prefix>`, never by enrollment.
6. **Passwords stay sealed.** Classmates' CMS passwords are sealed with the vault public key (`packages/vault`, X25519 + AES-256-GCM, bound to the enrollment). Only the checker holds `CREDENTIALS_PRIVATE_KEY`; the web app gets only the public key. A missing or unknown key is a config problem: never pause students for it.
5. **Real portal HTML with personal data is never committed.** Fixtures must be scrubbed.

## Repo layout

```
packages/portal-client   CMS sign-in, CMS→LMS SSO, parsers (assignments, lecture notes, quizzes, announcements, attendance, results)
packages/core            pure rules: diff engine, reminders, attendance/result diffs, account planning (carriers, schedules), PKT formatting
packages/vault           sealed-box encryption for stored CMS passwords, plus `keygen`
packages/db              Drizzle schema + SQL migrations (Postgres)
apps/worker              check cycle, store, email (Resend) + web push digests, schedule, CLI, Neon Function entry (src/function.ts)
apps/android             Native Android app (Kotlin, Glance, WorkManager) for the home-screen widget. Not a pnpm package:
                         built with Gradle, see apps/android/README.md (tools in C:\Users\hp\android-dev, signing key gitignored).
apps/web                 Next.js 16 app (Vercel): API in src/server (plain (Request, deps) => Response functions, tested
                         without Next), thin route files in src/app/api, service worker public/sw.js, screens in
                         src/app (landing, signin) and src/app/(app) (today, alerts, courses, attendance, settings, setup:
                         one shared layout with the tab bar). Design system: apps/web/DESIGN.md.
neon.ts                  Neon config: `checker` function + day/night schedule triggers + function secrets
```

## Portal facts (verified live on 15 Nov 2026)

- CMS: ASP.NET WebForms at `https://cms.bahria.edu.pk`. Login `/Logins/Student/Login.aspx`, no captcha. Karachi campus = `2`, role `None` = Student. Wrong password shows `Error! Invalid credentials provided.`. The idle session timeout is under 2 hours.
- `GET /Sys/Common/GoToLMS.aspx` → 302 to `https://lms.bahria.edu.pk/auth.php?C=<one-time token>` → LMS session.
- LMS: custom PHP. Pages `/Student/{Assignments,LectureNotes,Quizzes,Announcements}.php?s=<semester>&oc=<offered course>`. Both ids are base64 numbers (`MjAyNjM=` = 20263 = Fall 2026; `oc` is the same for every student in a section).
- Assignment deadlines can be extended (`title="Extended "` or `"Extended only for missing"`), and the same assignment can appear in several rows (handled with occurrence keys).
- "12:00 am on 18 Oct" means the night of the 17th. `formatDeadline` shows it as "Sat 17 Oct, midnight".
- **LMS change, 17 Nov 2026 (~5 pm PKT):** dropdown values and download keys became opaque base64url tokens (`A…`, ~86 chars), re-issued on every page and sign-in; any token keeps working later, the old base64 ids no longer work, and file names are no longer in the page. So: semesters are read from their label ("Fall-2026"); a course's section id (offered course id) comes from the student's CMS timetable by exact title (`sectionIdsByTitle`, else their existing enrollment; unknown = skipped with `COURSE_UNMATCHED`, enrollments kept); new lecture files are noticed by count (`fileCount`) and released solutions / quiz files by the link appearing (`hasSolution`, `hasQuizFile`). Re-uploaded assignment files can no longer be detected.
- CMS timetable: `/Sys/Student/CourseRegistration/TimeTable.aspx`; the grid is drawn by JS from JSON in the hidden field `BodyPH_hfCalendarJson`.
- Results page (`/Sys/Student/Exams/ExamResult.aspx`, re-checked live 4 Dec 2026): one table per semester, `<caption>Fall-2026</caption>`, ending in a row `GPA: 3.26, CGPA: 3.26` ("N/A" until posted).
- Exam seating plan: `/Sys/Student/ExamSeatingPlan/ExamSeats` (Exams menu). With no plan (4 Dec 2026) it redirects to the dashboard showing "Error! No exam seating plan record found." **Unverified:** a published plan's layout; it is read generically (every table but the profile, as text). Capture a scrubbed copy the first time one appears and write a strict parser.
- The Announcements page is never used. Quizzes only get a file and solution after the quiz.
- **Teacher surveys (verified live 23 Dec 2026):** while any are pending, the CMS sign-in redirects to `/Sys/Student/QualityAssurance/QualityAssuranceSurveys.aspx` (list: #, Semester, Name, Course Title, Teacher, Status, Action; "Evaluate" links to `SurveyStudentCourseWise.aspx?...`). Attendance and results still load; the LMS stays locked. Per course: Survey Form-1 "Student Course Evaluation Questionnaire" (44 questions; its "Demographic Information (Optional)" block is still required: full/part time, disabled, gender, age group, campus; plus an attendance band) and Survey Form-10 "Teacher Evaluation Form" (18 Likert, 2 optional comments, 4096 chars). Option values differ per question and page load, so answers are stored by label. A submit (WebForms postback) 302s to the list with "Success! Survey has been submitted." and the row disappears. One Form-10 was sent live with the owner's approval; on 23 Dec 2026 the checker filled the owner's surveys (9 Form-1 and 1 Form-10 in the first run, all accepted).
- Community service: `/Sys/Student/Exams/CommunityServices.aspx` (Exams menu), grid `#BodyPH_gvCommunityServices` (Semester, Organization, Job Title, Completed Date, Hours) with a total in the footer. A student with none is redirected to the dashboard with "Error! No Record Found." (an empty list).

## Commands

```
pnpm install
pnpm build          # typecheck all packages
pnpm test           # 345 tests, no network or DB server needed (PGlite + undici MockAgent). Worker tests take ~3 min: each boots PGlite + migrations (speed-up idea: migrate once, clone per test)
pnpm once           # one check (first run per course = silent baseline)
pnpm status         # stored items and last runs
pnpm start          # local loop: 30 min by day, 2 h overnight
pnpm test-email / pnpm resume / pnpm migrate
pnpm probe          # (packages/portal-client) live read-only smoke test
pnpm --filter @bahria-alerts/vault keygen   # new vault key pair (private → worker env, public → web app)
pnpm --filter @bahria-alerts/worker vapid-keys   # web push key pair (both → worker env, public → web app)
pnpm --filter @bahria-alerts/web dev        # web app on http://localhost:3000 (needs apps/web/.env.local, see .env.example)
pnpm --filter @bahria-alerts/web build:next # production build
pnpm --filter @bahria-alerts/web seed:demo  # demo student + alerts on the DEV branch; prints a localhost session token
neon deploy --env apps/worker/.env   # deploy the function, its secrets and triggers (see note below)
neon logs query --branch main --source function --since 1h   # function logs (CLI 9.5 has no `neon functions logs`)
neon triggers list
```

Deploy note: with neon CLI 9.5.0, `--env apps/worker/.env` did not load the secrets (plan said they were unset), and the cause is unknown. What worked was loading the file into the PowerShell process and then running `neon deploy`:

```
Get-Content apps\worker\.env | Where-Object { $_ -match '^\s*[A-Z_][A-Z0-9_]*=' } | ForEach-Object { $k, $v = $_ -split '=', 2; $v = $v.Trim().Trim('"'); if ($v) { [Environment]::SetEnvironmentVariable($k.Trim(), $v, 'Process') } }; neon deploy
```

Private files (never commit): `apps/worker/.env` (CMS login, OWNER_EMAIL, RESEND_API_KEY), `.env.local` (DATABASE_URL and DATABASE_URL_UNPOOLED from `neon deploy`), and `.neon`.

## Status (15 Nov 2026)

- ✅ Phase 0: portal-client, verified live (9 courses, 41 assignments, attendance, results).
- ✅ Phase 1: built, with Neon Postgres and Resend. The first baseline stored 147 items, and the 24 h reminder emails arrived correctly.
- ✅ **Running 24/7 as a Neon Function** (since 15 Nov 2026) in the production Neon project (branch `main`; IDs are in `.neon`, not in the repo). Triggers `checks-day` and `checks-night` are enabled. The first scheduled run (10:30 UTC) logged `Cycle ok`. The fresh DB got a silent baseline (147 items) from the laptop first.
- The first Neon project was deleted on 15 Nov 2026. Don't run the laptop `pnpm start` loop alongside the function: it would check the portal twice and share the same DB.
- A normal check reads 11 pages (attendance, results, 9 assignment pages). Lecture notes, quizzes and announcements are re-read only every 6 h / 24 h, which is why the first baseline read 38.
- ✅ **Phase 2 step 1 deployed** (15 Nov 2026, 22:13 UTC): per-student accounts in the worker (see below). Migration 0001 is applied to production; a check with the new code ran `Cycle ok` (1 account, 9 courses). Vault key pair `756a39ca6518` is in `apps/worker/.env` (`CREDENTIALS_PRIVATE_KEY` deployed as a function secret; `CREDENTIALS_PUBLIC_KEY` is for the web app).

## Phase 2 decisions (15 Nov 2026)

- **No domain yet (no budget).** Classmates get **web push** plus an in-app alerts page; email stays owner-only (`onboarding@resend.dev` only delivers to the Resend account owner). Add email for classmates later with a domain (the GitHub Student Pack may give one free).
- **Sign-in = the student's CMS login (option A).** Enrollment + CMS password, checked live against the CMS, then sealed and stored. Signing in again = updating the password. Sessions are our own signed, httpOnly cookies. No email needed.
- **Per-student accounts (Phase 4 moved forward).** Every student, the owner included, has a `portal_accounts` row. Each check:
  - picks the fewest **carriers** that cover every known course (owner first) to read class pages for everyone, with stand-ins when a carrier fails; survey-locked students only carry courses nobody else takes (`packages/core/src/accounts.ts`);
  - visits each student's **personal pages** (attendance, results) every 2 h by day / 4 h at night, and **every check while one of their assignments is due within 4 h**, so reminders skip people who just submitted;
  - learns each student's courses from their own LMS (`enrollments`), so class alerts go to everyone in the course, any section. Students can mute a course.
- The owner's password comes from env (`BAHRIA_PASSWORD`); `pnpm resume` un-pauses the owner's account. Classmates un-pause by signing in again on the web app.
- `deliveries` get a `push` row per user with a subscription. The worker's push sender (`apps/worker/src/notifier/pusher.ts`, `web-push` + VAPID) sends one grouped notification per person per check to each device, deletes gone devices (404/410), retries busy push services, and sends 3-hour reminders as high priority. Notification payload: `{ title, body, url: "/alerts" }`, which the web app's service worker must show. ✅ Deployed 15 Nov 2026, 22:5x UTC, with VAPID keys from `apps/worker/.env` (`VAPID_PUBLIC_KEY` also goes to the web app; changing the keys invalidates every subscription).

- **Web app backend built** (16 Nov 2026), not deployed. API: `POST/DELETE /api/session` (CMS sign-in / sign-out), `GET/DELETE /api/me` (status / delete my data, needs `{"confirm":"delete my data"}`), `PATCH /api/courses/:id` (`{muted}`), `POST/DELETE /api/push` (device subscribe / remove), `GET /api/alerts?cursor=` (30 days, 30 per page), `GET /api/config` (VAPID public key). Details:
  - Sessions: random 32-byte token in a `__Host-ba_session` cookie (HttpOnly, Secure, SameSite=Lax, 90 days, extended on use); the DB stores only its SHA-256 (`sessions`, migration 0002).
  - Rate limits (`sign_in_attempts`, keys hashed): 3 sign-ins per enrollment per 15 min, 10 per IP per hour. A malformed enrollment never reaches the CMS.
  - Every write checks `Origin` (APP_ORIGIN, else the request's own origin). Bodies: JSON only, 8 KB max, zod-validated. Errors are `{ error: { code, message } }` with safe messages.
  - The web app has only the vault PUBLIC key; startup refuses a `CREDENTIALS_PRIVATE_KEY` in its env.
  - Built with **webpack** (`--webpack`): Turbopack can't resolve the repo's `./x.js` → `x.ts` imports; `next.config.ts` sets `extensionAlias`.
  - `typecheck` runs `next typegen` first, because `next-env.d.ts` imports generated `.next/types`.
  - Known gap: two simultaneous sign-ins for one enrollment could both pass the rate-limit count (no lock). Fine at class scale.

## Next steps

1. Rule for schema changes that break old code: `pnpm migrate`, then straight away `neon deploy`, just after a :00/:30 trigger. Test the migration on a Neon branch copy first (`neon branches create --name x --parent main`, point DATABASE_URL at it, `pnpm migrate`, `RESEND_API_KEY= pnpm once`, delete the branch).
2. ✅ Deployed bundle verified (16 Nov 2026): every scheduled run since the deploys logs `Cycle ok` with `accounts` and `pushSent` in the stats, 0 problems. Pages per check: 9 (assignments), 11 every 2 h (+ attendance, results), more every 6 h (+ lecture notes, quizzes).
3. ✅ **Web app deployed** (16 Nov 2026) at **https://bahria-alerts.vercel.app**. Migration 0002 is applied to production. Vercel project `bahria-alerts` (Hobby plan; linked in `.vercel/`), root `apps/web`, Node 24.x, settings in `apps/web/vercel.json`. Production env: `DATABASE_URL` (pooled prod), `CREDENTIALS_PUBLIC_KEY`, `VAPID_PUBLIC_KEY`, `APP_ORIGIN`, all marked sensitive.
   - Deploy: `npx vercel@65.16.0 deploy --prod` from the **repo root** (`.vercel/` there links the project; `.vercelignore` keeps env files out of the upload).
   - Region: `"regions"` in `vercel.json` was **ignored** by CLI deploys (functions ran in `iad1`). The project setting `serverlessFunctionRegion: sin1` works on Hobby; check `x-vercel-id` shows `::sin1::`.
   - In Git Bash, `vercel api /v9/...` needs `MSYS_NO_PATHCONV=1`, or the path gets mangled.
   - Checked live: pages, manifest, icons, `sw.js`, `/api/config`, security headers, foreign `Origin` refused, a malformed enrollment never reaches the CMS. **Not yet checked:** a real sign-in and a real push on a phone.
4. ✅ **UI screens built** (16 Nov 2026) and approved by the owner: "the Chowkidar on an exercise copy" (apps/web/DESIGN.md). Landing, sign-in (he closes his eyes while you type the password), setup (iPhone Home Screen steps, permission, denied, unsupported; a local test notification once on), alerts (grouped by Karachi day, urgent marked in red), settings (course mute, devices, sign out, delete my data), PWA manifest and icons. Checked at 320 to 1440 px. Not yet tested: a real push subscription on a phone (do it after the first deploy).
   - Local dev: `apps/web/.env.local` points at the schema-only Neon branch `dev`, never production; `seed:demo` refuses any DB with an owner account.
5. ✅ **Attendance page and alert focus** (16 Nov 2026):
   - **Attendance is judged over the whole semester** (owner's rule): a course may be missed for 25% of its hours over 16 weeks, i.e. 25% x weekly hours x 16 (3 h a week = 48 h, 12 h allowed). The page shows hours left to miss (and whole classes, when all classes are the same length), close-to-limit (a week of classes or less left) and over-limit states. `attendanceOutlook` / `scheduleFromSlots` / `scheduleFromCredits` in core.
   - Weekly hours come from the student's **CMS timetable** (`/Sys/Student/CourseRegistration/TimeTable.aspx`, verified live 16 Nov 2026: JSON in the hidden field `BodyPH_hfCalendarJson`, 96 x 15-minute `timeSlot`s; titles match the attendance page's "Offered Course Title" exactly). The checker reads it at most once a day per student; back-to-back slots count as one class. If it can't be read, the last known hours stay, else credit hours stand in (theory = credits h/week, lab = 3 h per credit; both matched the live timetable). Stored on `attendance_snapshots` (migration 0003).
   - Attendance alerts say "Missed X of the Y hours allowed this semester. Z left." The old "below 75% so far" warning is gone (unfair early in the semester).
   - Alert buttons: only in-app next steps ("See your attendance", "Sign in again", "Open the CMS" for surveys). **LMS "Submit" links were built and removed at the owner's request**: without an LMS session the LMS sends you to the CMS home page, so they saved nothing. "Submitted ✓" stamps stay. A tap on a notification opens `/alerts?a=<event id>`, scrolled to and highlighted.
   - Navigation: Today / Alerts / Attendance / Settings as bottom tabs on phones, top links on big screens.
   - ✅ **Today screen** (`/today`, `GET /api/today`; the app now opens here): the student's classes today from their timetable (`timetable_classes`, migration 0004, replaced on each daily timetable read; rooms kept, teacher names not), the class on now, and for each finished class "Present ✓ / Marked absent ✗ / Not marked yet" (`markFor` in core: attendance changes found after the class started). The checker now also re-reads a student's attendance 15 minutes after each of their classes ends (`nextAfterClassCheck`), so marks show up soon after class. Home-screen widgets aren't possible for web apps on iPhone/Android; a Windows 11 widgets-board card (Edge, experimental) is a possible later step.
   - ✅ **Android home-screen widget** (17 Nov 2026; owner chose our own app over the Play Store or KWGT): `apps/android`, a 1.4 MB signed APK published as a **GitHub release asset** (`bahria-alerts.apk`, never committed); the web app's `/downloads/bahria-alerts.apk` redirects to the newest release (since 1 Dec 2026: a GitHub-triggered Vercel build had dropped the old gitignored copy, so the download 404'd). Settings → "Connect the widget" creates a read-only **widget key** (`widget_keys`, migration 0005, SHA-256 only, max 5 per student, revocable) and hands it to the app through an Android intent link; the app accepts it only for `https://bahria-alerts.vercel.app`. The widget fetches `GET /api/widget/today` (Bearer key) about every 30 min and on tap. **Back up `apps/android/bahria-alerts-release.jks` and `keystore.properties` off this laptop**: without them no update can be installed over the app students have. iPhone: Scriptable is the free route if wanted later. Works on the owner's phone (17 Nov 2026).
     - **v1.1** (17 Nov 2026): Settings shows "Widget connected" (with last update) instead of the steps once the app has used its key, and notices the connection by itself; unused keys from extra Connect taps are dropped (they showed as a second "connected" widget); the app revokes replaced/disconnected keys (`DELETE /api/widget/key`), offers "Add widget?" right after connecting, shows "Updating…" on refresh, never shows yesterday's card as today, and blocks Android 12+ device-to-device copies of the key.
   - ✅ **Mark watch** (17 Nov 2026, owner: "as soon as the teacher submits, the student should get it"; no performance risk): the CMS tells no one when a class is marked, so the checker looks, but cheaply. Trigger `checks-watch` (neon.ts) runs every 5 minutes, 8:05 am to 6:55 pm PKT, between the regular :00/:30 checks, in **watch mode** (`runCycle(deps, "watch")`: no class pages, no LMS). For each class still waiting for its mark (10 min after it starts until 4 h after it ends, `packages/core/src/watch.ts`), **one student (a scout)** is signed in and only their attendance page read, longest-unchecked first so sign-ins spread out; when the scout's class is marked, everyone else in it (same offered course, start time and room) is read in the same run. A class with nobody waiting costs one DB query. The regular checks run the watch too, after their visits. Never re-reads anyone within 4 minutes; a student whose sign-in failed isn't retried in that run (another classmate scouts instead); the run lease still allows one check at a time; watch runs stop starting visits after 3 minutes. `portal_accounts.attendance_checked_at` (migration 0006) records quick looks without touching `last_checked_at` (which drives the submission re-checks). Attendance pushes are now high priority.
     - **Instant widget refresh** (live 17 Nov 2026, Firebase project `bahria-alerts`; app v1.3 published; `FCM_SERVICE_ACCOUNT` deployed; the service-account JSON is backed up by the owner, never in the repo): after an attendance mark the checker sends each of that student's widgets a silent Firebase message `{t: "refresh"}` (`apps/worker/src/notifier/waker.ts`, FCM HTTP v1 with a service account, no SDK; only "refresh" goes through Google). The app (v1.3, `Push.kt`) registers its token with `PUT /api/widget/push-token` (Bearer key; `widget_keys.push_token`). Needs `apps/android/app/google-services.json` (gitignored) at build time and `FCM_SERVICE_ACCOUNT` (base64 JSON) in `apps/worker/.env` + `neon deploy`. Without them everything works as before. A phone registers its token after its first successful refresh on v1.3.
   - ✅ **Redesign + Courses screen** (25 Nov 2026, owner: a classmate found the UI cluttered): "calm, with glass accents" (apps/web/DESIGN.md): solid cards on a soft lit background, frosted glass only on the two floating bars, one typeface, colour only for meaning, two-line rows that open on tap, light and dark. Tabs: Today, Alerts, **Courses** (new: `getCourses`/`getCourse` in `src/server/courses.ts`, `GET /api/courses[/:id]`; per-course assignments/lectures/quizzes with the student's own submitted state; course mute moved there), Attendance; Settings behind a gear. Push notifications now group "8 new lecture notes" per kind and course (`renderPush`), so busy checks don't hide them behind "+7 more" (lecture alerts were already being pushed). Next.js 16.4.3 → 16.4.6 (the build refused 16.4.3: 7 moderate advisories, fixed in 16.4.5).
   - **Widget redesign, app v1.4** (30 Nov 2026): the widget now matches the light web design (violet hero, white day card, status chips, black refresh circle; see apps/android/README.md "Design"), adapts to its height, has a picker preview, and redraws at each class start and end. Built and signed; not yet seen on a phone.
   - **Alert fixes** (4 Dec 2026): (1) since the 17 Nov LMS change, decoding the opaque download tokens as old keys occasionally yielded a junk "file name" (random bytes ending in e.g. `.J`): one false "Assignment file updated" alert (28 Nov) and two checks failed on a NUL byte Postgres refused (2 Dec). `fileNameFromDownloadHref` now accepts only the exact old key shape (standard base64, valid printable UTF-8, numeric student id), `cleanText` drops control characters, and the store strips NUL from everything it writes (`pgSafe`). (2) Attendance **corrections** (hours switched between present and absent, total unchanged) now send an "Attendance corrected" alert with the updated allowance; before, only rising totals alerted, so a fixed mark left "you've used all your allowance" as the last word. `splitAttendanceChange` separates new marks from switches; hours that only disappear send nothing. Today/watch count only new marks; a correction re-splits a class already marked.
   - **Exams: GPA and seating plan** (4 Dec 2026, migration 0007): the results page is read by semester (`getResultSemesters`), each semester's GPA/CGPA stored in `result_semesters` (double precision; compared to 2 decimals) and courses keep their semester, credit hours and grade points; "GPA posted/updated" alerts (`diffGpa`; a missing GPA row keeps the last known GPA). The seating plan page is read at most every 3 h per student on personal visits (`apps/worker/src/exams.ts`), stored in `exam_seating` (tables as plain text, size-capped, fingerprinted); "seating plan is out / changed" alerts (`diffSeating`), high on the alerts page; a plan with no readable table still alerts and emails the admin. Web: **Exams** tab (`/exams`, `GET /api/exams`): seating plan (Save as PDF through the print dialog, print stylesheet prints the plan alone), CGPA, grades per semester. A seating failure never fails the visit. Portal hardening: responses over 5 MB are refused, redirects are followed only to https *.bahria.edu.pk.
   - **QA surveys** (4 Dec 2026, owner's decision, reversing 15 Nov): optional survey filling. Rule 1 changes only for that opted-in submission.
     - **Deployed 23 Dec 2026, ~13:45 UTC** (migration 0008 applied to production after a test on a branch copy; checker and web app deployed). Sign-in no longer throws `SURVEY_LOCK` (`signIn()` returns `{ surveysPending }`): before this fix, locked students got no attendance or result checks (seen in production on 23 Dec). Each student picks on `/surveys` (linked from the lock banner, the alerts and Settings): "I'll fill them myself" or "Fill them for me". Filling uses one answer set (presets Agree to all / Mixed positive / Neutral, plus own picks and comments per question), per-course changes (preset, comments), "About you" for Form-1, and the attendance band (real attendance by default). A review step shows every pending survey exactly as it would be sent (`POST /api/surveys/preview`, same `resolveSurvey` as the checker), and nothing is saved as "auto" without `confirm: true`.
     - The checker (`apps/worker/src/surveys.ts`) fills at most 10 per visit, inside a 3-minute budget, one at a time with the portal delays. It never retries a submit. If the CMS doesn't accept one, filling stops (`stoppedReason`) and the student and admin are told. Every attempt is logged in `survey_submissions` and shown on the screen. An unanswerable question is skipped until the student changes their answers. Global off switch: `SURVEY_AUTOFILL=off` in the worker env.
     - Forms are learned from the live page (`survey_forms`), so a new question shows up on the screen before anything is filled.
   - **Community service alerts** (deployed 23 Dec 2026): the page is read every 3 h per student on personal visits. The first read is a silent baseline; afterwards new or changed hours send "Community service credited". The list and total are on the Exams tab (`#community`).
   - **Customize widget, app v1.6** (4 Dec 2026): layouts, themes/custom colours/photo, sheet, corners, text size, toggles (see apps/android/README.md). Published as a GitHub **pre-release** (the site's download keeps serving the latest full release) until checked on a phone.
     - **v1.7** (4 Dec 2026, owner: "only the colour theme switching is working"): in v1.6 the Layout / Under the class / Corners buttons ignored taps (not clickable; see the Android README). Fixed and checked on an Android 15 emulator: every layout, sheet and corner, custom colours (dark text on light ones), photo (kept pending until Save), Glass, a 2-row widget. Shared `WidgetGeometry` for the widget and the preview; the Customize screen redesigned (preview on a dark stage, option grid, colour grids, hex with a colour chip, switch rows). First Android unit tests (11).
     - v1.7 made the download for everyone (5 Dec 2026, after the owner checked it on their phone).
   - **Exams tab redesign** (5 Dec 2026): a muted status line for the seating plan under the title (the plan itself, once out, is the one highlighted block), the CGPA as the only card (with the latest GPA and graded credits, shown only when every graded course's credits are known), then "Semesters" as one list with hairlines; once a seating plan is published the CGPA card becomes a slim two-line bar under it, so the plan leads the page (`Semesters.tsx`, client): each row opens to its courses, the newest graded semester open; open/close animates with transform and opacity only (FLIP on the rows below), none with reduced motion. Local screenshots need the production build (`build:next` + `start`): the CSP blocks dev mode's eval, so dev pages never hydrate.
   - **Tab bar** (4 Dec 2026): five equal slots (`minmax(0, 1fr)`; plain `1fr` let "Attendance" widen its own slot), the active dark pill sits behind the icon (same size in every tab) with the label under it. A pill around "Attendance" with 12 px padding needs ~87 px, but a slot is 55 to 74 px on 320 to 430 px phones.
6. Optional cleanups: replace `test/fixtures/cms/*.reconstructed.html` with scrubbed real captures; verify the survey page URL; start with about 5 classmates and watch how the CMS reacts to many logins from one IP before opening up.
