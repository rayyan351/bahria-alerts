# Bahria Alerts: context for Claude Code

Read this first. It is the handoff from the chat where this project was planned and built (14 to 15 Nov 2026).
The full design lives in the doc "Bahria Alerts — Discovery & Architecture" (in the owner's Claude artifacts).

## The owner

- Muhammad Rayyan, BS Artificial Intelligence student at Bahria University Karachi (3rd semester, BS (AI)-3 (A) Morning), and a full-stack web developer.
- Works on **Windows, VS Code, PowerShell**. Use `pnpm` (not npm) in this repo. Give PowerShell-friendly commands (`copy`, `\` paths).
- Busy until about 6 pm. Cares a lot about clean architecture, professional folder structure, testing every failure scenario, and design.
- Prefers being told plainly when something is a guess or unverified.

## The product

Bahria's LMS (assignments, lecture notes, quizzes) and CMS (attendance, results) send **no notifications**.
Bahria Alerts checks them on a schedule and emails students when something changes: new assignments, deadline changes and extensions, re-uploaded files, released solutions, new lecture files, 24 h and 3 h deadline reminders, plus attendance and result alerts for the owner only.

## Non-negotiable rules

1. **Read-only.** The only form ever submitted is the CMS sign-in. Never automate the teacher-evaluation surveys or anything else. The owner asked once; we decided against it (fake evaluations of real teachers, and it would turn a read-only helper into something the university could call misuse). The tool only detects the survey lock and notifies.
2. **Polite to the portal.** At least 1.2 s between requests, the login POST is never retried, and checks pause after 2 wrong-password answers.
3. **No alerts from bad data.** A failed fetch sends nothing. A changed page layout throws `LAYOUT_CHANGED`, which stops that page only and emails the admin.
4. **Privacy.** Personal fields (submission state, marks) live under `personal` on parsed rows and never reach class-wide alerts or shared DB rows. LMS download keys contain the viewer's student id: keep only the file name. No secrets in logs; use `redactUrl()`.
5. **Real portal HTML with personal data is never committed.** Fixtures must be scrubbed.

## Repo layout

```
packages/portal-client   CMS sign-in, CMS→LMS SSO, parsers (assignments, lecture notes, quizzes, announcements, attendance, results)
packages/core            pure rules: diff engine, reminders, attendance/result diffs, PKT formatting
packages/db              Drizzle schema + SQL migrations (Postgres)
apps/worker              check cycle, store, email (Resend) digests, schedule, CLI, Neon Function entry (src/function.ts)
neon.ts                  Neon config: `checker` function + day/night schedule triggers + function secrets
```

## Portal facts (verified live on 15 Nov 2026)

- CMS: ASP.NET WebForms at `https://cms.bahria.edu.pk`. Login `/Logins/Student/Login.aspx`, no captcha. Karachi campus = `2`, role `None` = Student. Wrong password shows `Error! Invalid credentials provided.`. The idle session timeout is under 2 hours.
- `GET /Sys/Common/GoToLMS.aspx` → 302 to `https://lms.bahria.edu.pk/auth.php?C=<one-time token>` → LMS session.
- LMS: custom PHP. Pages `/Student/{Assignments,LectureNotes,Quizzes,Announcements}.php?s=<semester>&oc=<offered course>`. Both ids are base64 numbers (`MjAyNjM=` = 20263 = Fall 2026; `oc` is the same for every student in a section).
- Assignment deadlines can be extended (`title="Extended "` or `"Extended only for missing"`), and the same assignment can appear in several rows (handled with occurrence keys).
- "12:00 am on 18 Oct" means the night of the 17th. `formatDeadline` shows it as "Sat 17 Oct, midnight".
- The Announcements page is never used. Quizzes only get a file and solution after the quiz.
- Mandatory teacher surveys lock the LMS after mids and finals. **Unverified:** the exact URL or page shown then. `isSurveyPage()` guesses `/QualityAssurance|Survey/`. Verify it next time surveys open.

## Commands

```
pnpm install
pnpm build          # typecheck all packages
pnpm test           # 125 tests, no network or DB server needed (PGlite + undici MockAgent)
pnpm once           # one check (first run per course = silent baseline)
pnpm status         # stored items and last runs
pnpm start          # local loop: 30 min by day, 2 h overnight
pnpm test-email / pnpm resume / pnpm migrate
pnpm probe          # (packages/portal-client) live read-only smoke test
neon deploy --env apps/worker/.env   # deploy the function, its secrets and triggers
neon functions logs checker
```

Private files (never commit): `apps/worker/.env` (CMS login, OWNER_EMAIL, RESEND_API_KEY), `.env.local` (DATABASE_URL and DATABASE_URL_UNPOOLED from `neon deploy`), and `.neon`.

## Status (15 Nov 2026)

- ✅ Phase 0: portal-client, verified live (9 courses, 41 assignments, attendance, results).
- ✅ Phase 1: built and **running for real** from the owner's laptop with Neon Postgres and Resend. The first baseline stored 147 items, and the 24 h reminder emails arrived correctly.
- 🔜 **Blocker for 24/7 running:** the Neon project `billowing-mouse-28518830` (org `org-restless-lab-09120267`) is in **`aws-ap-southeast-2`**, but Neon Functions and triggers only run in `aws-us-east-1`, `aws-us-east-2`, `aws-eu-central-1` and `aws-ap-southeast-1`.

## Next steps

1. **Move to a Neon project in `aws-ap-southeast-1`** (Singapore, the closest supported region to Pakistan). Use the Neon agent skills for exact commands: create or link the new project, then `neon deploy` to pull the new `DATABASE_URL`s, `pnpm migrate`, and `pnpm once` (silent baseline on the fresh DB, which is fine), then `neon deploy --env apps/worker/.env`. Verify with `neon functions logs checker` (expect `Cycle ok`), then stop the laptop `pnpm start`. Remove the old project only after the owner confirms. If triggers are unavailable (404 "function triggers not available"), follow the neon-functions skill's fallback.
2. Optional cleanups: replace `test/fixtures/cms/*.reconstructed.html` with scrubbed real captures (the live probe already confirmed the parsers); verify the survey page URL.
3. **Phase 2, the web app:** classmate sign-up (email magic link), per-course subscriptions, web push via an installable PWA (iOS only after "Add to Home Screen"), settings, unsubscribe and delete-my-data, landing page. **The owner wants to trigger his own design skill when design work starts, so tell him before doing UI design.** Likely stack: Next.js App Router + Tailwind + shadcn/ui on Vercel, sharing `packages/db`.
4. Phase 4: personal alerts (attendance, results) for consenting classmates, with AES-256-GCM-encrypted stored credentials. In Phase 1 the only password is the owner's, in env.
