# Bahria Alerts design

> **30 Nov 2026: light, phone-first refresh.** DM Sans, a 440 px column (centred on desktop), white
> 24 px cards on `#f4f4f1` with two soft washes and grain, a floating frosted tab bar (black active
> pill, unread dot on Alerts; "read" is kept in the browser, `lib/seen.ts`), a violet "Next class"
> hero, lemon `#eef27a` for hours-left chips, one attendance tone rule (`lib/tone.ts`: red under 75%
> or 2 h left or less, amber 3 h or less, else accent). Settings opens from the avatar on Today.
> All tokens are in `src/app/globals.css`. The sections below describe the previous pass where they differ.

## Direction: calm, with glass accents (25 Nov 2026)

Chosen by the owner after a classmate found the first design ("the Chowkidar on an exercise copy")
cluttered. The brief: clean and professional, still distinctive, easy for anyone, works on every
phone. The watchman (`components/Chowkidar`) stays as the product's character: the landing hero,
the sign-in card and empty screens.

- **A soft lit background** (`body::before`: three faint glows, fixed, no blur) under **solid
  cards**, so text is always crisp, in sunlight too.
- **Frosted glass on the two floating bars only** (the top bar, the phone tab bar) and the hero's
  notification card. Blur is costly on budget Android phones, so it is never used for content;
  where `backdrop-filter` isn't supported the bars fall back to a near-solid fill.
- **One typeface**: Archivo (self-hosted), headings slightly wide (`wdth` 106 to 112), body normal.
  No handwriting font, no ruled lines.
- **Colour means something**: one accent (royal indigo, `--brand`) for actions and "you are here";
  green good, amber close to a limit, red urgent or over. Everything else is neutral.
- **Progressive disclosure**: every alert and attendance row is two lines; a tap opens the
  details and the one next step (`<details>`, so it works with no JavaScript and with screen
  readers).
- Light and dark follow the phone (`prefers-color-scheme`); `themeColor` matches each.

## Tokens (`src/app/globals.css`)

| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `--bg` | `#eef1f8` | `#0a0f1f` | page |
| `--surface` / `-2` / `-3` | white / `#f4f6fb` / `#e9edf6` | `#121a31` / `#18213b` / `#212b48` | cards, hover, tracks |
| `--text` / `-2` / `-3` | `#0f1838` / `#4a5676` / `#7a84a2` | `#edf0fa` / `#aab3cf` / `#7983a2` | text levels |
| `--brand` | `#3349d6` | `#8d9bff` | the one accent |
| `--good` / `--warn` / `--bad` | `#128a5c` / `#b86e00` / `#d23a2e` | `#45d19a` / `#f3b544` / `#ff7b6e` | meaning only |
| `--glass` | white 68% | navy 62% | the two bars |

Radius: cards 22, inner 16/12, buttons 14. Shadows are soft and low. The watchman keeps his own
palette (`--ink`, `--margin`, `--highlight`, `--lantern`).

## Building blocks (`src/components/ui.module.css`)

`pageHead/pageTitle/pageSub` (a title and at most one quiet line), `section/sectionTitle`, `card`,
`list` + `row` (60 px rows split by hairlines; the whole row is the target), `well` (tinted icon
square), `pill` (status), `newDot`, `btn` (+ `primary`, `danger`, `small`), `switch` (on/off),
`input`/`select`, `banner`, `error`, `empty`, `clamp2` (two lines then an ellipsis: long course
names stay readable instead of being cut to "Comm…").

## Navigation

- Four places, each an icon and a word: **Today, Alerts, Courses, Attendance**. Settings is the
  gear in the top bar (named for screen readers and in a tooltip).
- Phones (below 760 px): a floating frosted tab bar, the open tab in the accent with a soft pill.
  Big screens: the same four as links in the top bar.
- Shared layout (`src/app/(app)/layout.tsx`), page settle (`template.tsx`), shimmer skeleton
  (`loading.tsx`).

## Screens

- **Today**: an "On now" card (accent gradient, time left, progress) or a "Next class" card, then
  the day as one list: time, course and room, and one status pill (Present ✓, Absent ✗, On now,
  Not marked, or "in 40 min"). The allowance shows only when it needs attention (amber/red). After
  the last class, tomorrow's list.
- **Alerts**: grouped by Karachi day. Row: tinted icon, label and time, then "Course: what" in two
  lines. Tap for the detail and the next step. "Submitted ✓" as a green pill. A tap on a
  notification opens `/alerts?a=<id>`: that alert scrolls into view, opens and glows briefly.
- **Courses** (new): each course with what's due next and how many things are new (last 3 days);
  muted courses say so. A course page has its alerts switch (mute moved here from Settings) and
  three tabs (Assignments, Lectures, Quizzes): status pills, "Solution posted", week numbers, file
  counts, and a dot on new items.
- **Attendance**: a one-line verdict card, then each course as name, slim meter and the hours left
  (coloured by state); tap for the advice sentence and the raw numbers.
- **Settings**: grouped cards (account, devices, course alerts, the Android widget, sign out or
  leave).
- **Landing**: the one bold moment: a lit panel (sky by day, dusk when the phone is in dark mode,
  Karachi night after dark) where the watchman whistles and a real-looking notification slides in,
  worded by the real notification code. Then calm cards: what it watches, three numbered steps,
  how the password is sealed, questions.

## Motion

Pages settle in (300 ms). Rows open with a short fade. Meters grow once. The switch and tabs move
with spring curves (`--spring`, CSS `linear()`, no library). The hero plays once on load.
`prefers-reduced-motion` turns it all off. `scrollbar-gutter: stable` keeps pages from jumping
sideways.

## Writing

Sentence case. No all-caps labels, no eyebrows. Plain verbs ("Turn on alerts", "Sign in again").
Every empty screen says what it is and what happens next.

## Checking

Checked at 360×780, 390×844, 768×1024, 1024×768 and 1280 wide, light and dark. Locally:
`pnpm --filter @bahria-alerts/web seed:demo` (dev branch), `pnpm --filter @bahria-alerts/web dev`,
and a device-preview page that frames several sizes at once (not committed).
