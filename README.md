# Bahria Alerts

Alerts for Bahria University students when something changes on the LMS or CMS: new assignments, deadlines and extensions, lecture notes, attendance and results.

The design, discovery findings and roadmap live in the **"Bahria Alerts — Discovery & Architecture"** doc.

## Status

**Phase 0: `packages/portal-client`** ✅

Read-only client for the portals: CMS sign-in, CMS-to-LMS single sign-on, and parsers for every page we need, with 68 tests.

Next up: Phase 1, which adds the database, the diff engine and email alerts.

## Requirements

- Node.js 22 or newer
- pnpm (`corepack enable`, then pnpm comes with Node)

## Quick start

```bash
pnpm install
pnpm test          # runs every test, no network needed
pnpm typecheck
```

### Try it against the real portal (your own account, read-only)

```bash
cd packages/portal-client
cp .env.example .env   # put your enrollment and password in .env
pnpm probe             # all courses
pnpm probe --course "data structures"
pnpm probe --lms-only  # skip attendance and results
```

`.env` is gitignored. The probe only signs in and reads pages. It never submits anything.

## Repository layout

```
apps/                    (Phase 1+) web app and worker
packages/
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
