# Bahria Alerts

Alerts for Bahria University students when something changes on the LMS or CMS: new assignments, deadlines and extensions, lecture notes, attendance and results.

The design, discovery findings and roadmap live in the **"Bahria Alerts — Discovery & Architecture"** doc.

## Status

- **Phase 0: `packages/portal-client`** ✅ Verified on the live portal (15 Nov 2026).
- **Phase 1: change detection, database, reminders and email alerts** ✅ Built and tested (120 tests). Needs its first live run.
- Next: Phase 2, the web app (sign-up, settings, phone notifications, design).

## Requirements

- Node.js 22 or newer, and pnpm (`npm install -g pnpm`)
- A Postgres database (Neon or Supabase free tier)
- Optional: a Resend API key. Without one, emails are printed in the terminal.

## Quick start

```bash
pnpm install
pnpm test          # 120 tests, no network or database server needed
pnpm typecheck
```

### Database (Neon)

The repo is linked to a Neon project through `neon.ts` and `.neon`.

```bash
npm i -g neon@latest
neon login               # once, opens your browser
neon deploy              # in the repo root: writes DATABASE_URL and DATABASE_URL_UNPOOLED to .env.local
```

The worker uses node-postgres over the pooled URL for queries and the direct URL for migrations.

### Run the checker

```bash
cd apps/worker
cp .env.example .env     # fill in your CMS login and OWNER_EMAIL
pnpm once                # one check. The first run saves everything and sends nothing
pnpm status              # what is stored, and the last runs
pnpm start               # keep checking: every 30 min by day, every 2 h overnight
```

Other commands: `pnpm test-email`, and `pnpm resume` (after fixing a wrong password).

Database tables are created automatically on first run.

### What you get emailed about

| Alert | When |
|---|---|
| 📝 New assignment | A new row appears on a course's Assignments page |
| ✏️ Deadline changed | The deadline moves, including "extended only for missing" |
| 🔄 File updated / ✅ Solution released | The teacher re-uploads the file or posts a solution |
| ⏰ Due within 24 hours / 🚨 Due in N hours | Once each, per deadline |
| 📚 Lecture notes, 🧪 quiz files, 📢 announcements | Checked every 6 to 24 hours |
| ✅ / ❌ Attendance marked, 🎓 result posted | Owner only |
| 📋 Teacher surveys are open | Once, when surveys lock the LMS |

### Run it 24/7 on Neon (no laptop needed)

`neon.ts` declares a Neon Function, `checker` (entry: `apps/worker/src/function.ts`), and two schedule
triggers: every 30 minutes from 8 am to 10:30 pm Pakistan time, and every 2 hours overnight. Each trigger runs one check.

```bash
pnpm migrate                          # apply any new database migrations first
neon deploy --env apps/worker/.env    # uploads the function, its secrets and the triggers
neon functions logs checker           # see the checks running
```

- Your CMS password and Resend key go to Neon as the function's secrets, read from `apps/worker/.env`. They are never committed.
- The function only accepts genuine Neon trigger deliveries. Anything else gets 401/404.
- A lease in the database makes sure only one check runs at a time, even if a manual `pnpm once` overlaps a scheduled run.
- Neon Functions are available only in `aws-us-east-1`, `aws-us-east-2`, `aws-eu-central-1` and `aws-ap-southeast-1`.
- After deploying, stop any `pnpm start` on your laptop. It's harmless (the lease prevents double checks) but no longer needed.

### Probe the portal directly

```bash
cd packages/portal-client
cp .env.example .env
pnpm probe
```

## Repository layout

```
apps/
  worker/                the checker
    src/cycle.ts         one check: sign in, read, diff, save, remind, email
    src/store.ts         database queries
    src/notifier/        email rendering, Resend, delivery with retries
    src/schedule.ts      when the next check runs
    test/                full cycles against a fake portal + in-memory Postgres
packages/
  core/                  rules with no I/O: diff engine, reminders, formatting
  db/                    Drizzle schema and SQL migrations
  portal-client/         everything that talks to the Bahria portals
    src/
      http/session.ts    cookie jar, manual redirects, polite delays, retries
      cms/login.ts       CMS sign-in (ASP.NET form)
      cms/parsers.ts     attendance and results
      lms/parsers.ts     assignments, lecture notes, quizzes, announcements
      parse/             dates, base64 ids, table reading with header checks
      client.ts          BahriaPortalClient (the public API)
      errors.ts          PortalError codes
    test/
      unit/              parsers, dates, ids
      integration/       full client against a fake CMS + LMS (undici MockAgent)
      fixtures/          scrubbed HTML from the real portals
    scripts/probe.ts     live smoke test
```

## Design rules

1. **Read-only.** The only form ever submitted is the sign-in form. No surveys, no submissions, nothing else.
2. **Polite.** At least 1.2 s between requests. GETs are retried with backoff. The login POST is never retried, because repeated failed logins can lock an account.
3. **Fail loudly, alert never on bad data.** If a page's columns aren't exactly what the parser expects, it throws `LAYOUT_CHANGED` instead of guessing.
4. **Personal data stays separate.** Fields that belong only to the logged-in student (submission status, marks) sit under `personal` and must never go into class-wide alerts.
5. **No secrets in logs.** Error details never contain passwords. URLs pass through `redactUrl()` before logging. LMS download keys (which contain the viewer's student id) are never stored. Only the file name is kept.

## Guarantees the tests enforce

- The first check of a course never sends alerts (baseline).
- An alert is sent once: the database has a unique key per event, person and channel.
- Nothing is sent from a failed or unreadable fetch. A layout change stops that page only and emails the admin.
- An item counts as removed only after two successful checks without it.
- Two wrong-password answers pause all checks, so the account is never locked out.
- Reminders still go out when the portal is down.
- Attendance and results go to the owner only. Shared rows hold no personal data.
- Teacher-written text is escaped in HTML emails.

## Error codes

| Code | Meaning | What the worker should do |
|---|---|---|
| `LOGIN_FAILED` | Credentials rejected | Stop. Mark the account and tell its owner. Don't retry |
| `SESSION_EXPIRED` | Bounced to a login page | Sign in again once, then continue |
| `PORTAL_UNAVAILABLE` | Network error, timeout or 5xx (after retries) | Skip this cycle. Send no alerts |
| `LMS_HANDOFF_FAILED` | Go To LMS didn't land on the LMS | Retry next cycle. Log it |
| `SURVEY_LOCK` | Teacher surveys block the LMS | Pause LMS checks and notify students once |
| `LAYOUT_CHANGED` | Page structure changed | Stop parsing. Alert the admin. Send nothing |
| `TOO_MANY_REDIRECTS` | Redirect loop | Same as `PORTAL_UNAVAILABLE` |

## Fixtures and privacy

- LMS fixtures are real page HTML with personal data removed. Download keys are rebuilt with a fake student id (`999999`), and remarks are replaced.
- `test/fixtures/cms/*.reconstructed.html` are **rebuilt from observed structure**, not saved pages. They should be replaced with scrubbed real captures.
- Never commit raw captures. `captures/` and `*.raw.html` are gitignored.

## Still to verify on the live portal

- [ ] Real HTML for attendance and results (replace the reconstructed fixtures)
- [ ] The exact URL and page shown when teacher surveys lock the LMS (`isSurveyPage()` currently guesses `/QualityAssurance|Survey/`)
- [x] The error banner for a wrong password ("Error! Invalid credentials provided.", verified live)
- [ ] What a populated Quizzes or Announcements page looks like
