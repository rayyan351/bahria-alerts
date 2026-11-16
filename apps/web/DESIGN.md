# Bahria Alerts design

## Idea

**The Chowkidar.** Every Karachi student knows the night watchman who walks the street calling
"Jaagte raho!". Bahria Alerts is one: it walks the LMS every 30 minutes so students don't have to.
He is the product's character, and the hero knows Karachi's real time: whistle by day, lantern
after dark, and a live countdown to his real next round (`src/lib/rounds.ts`, same schedule as
`neon.ts`).

**Material: a school exercise copy.** Cool white paper, blue ruling every 32 px, the red margin
line, all text in ballpoint-blue ink (never black). Alerts are sticky notes slapped onto the copy.

## Tokens (`src/app/globals.css`)

| Token | Hex | Role |
| --- | --- | --- |
| paper | `#f4f6fb` | page |
| rule | `#cbd8f0` | ruled lines, dividers |
| ink | `#1a2a6c` | all text, outlines, primary buttons |
| margin | `#e5483b` | the margin line, urgency, destructive |
| highlight | `#ffe14d` | hover marks, the badge |
| leaf | `#1f9d6a` | good news (submitted, present, result) |
| sticky | `#fff3a6` | alert notes |
| night / lantern | `#0e1838` / `#ffb43d` | the hero after dark |

- Rhythm: `--line: 32px`. Vertical spacing is in lines.
- Content starts right of the margin line (`--margin-x`), left-aligned.

## Type

- **Archivo** (variable, width axis 62 to 125). Headlines extra-wide and black (`wdth` 112 to 125,
  weight 900, tight leading). UI and body at normal width. Numbers condensed (`wdth` 75) and tabular.
- **Kalam** (handwriting, South Asian) only for the watchman's voice and notes in the margin.
- Sentence case everywhere. No all-caps labels, no eyebrow labels, no "→" on buttons.

## Motion

- One orchestrated moment: on load the headline stretches awake (width 62 → 112), the watchman
  rises, blows the whistle, and an alert sticky note slaps onto the page. Tapping him repeats it
  with another kind of alert.
- Ambient: he blinks; his eyes follow the pointer (fine pointers only); the lantern flickers.
- Everything else moves only in answer to the user (press, toggle, open).
- Springs are CSS `linear()` curves (`--spring`, `--spring-soft`): no animation library.
- `prefers-reduced-motion` turns it all off.

## Components

- `Chowkidar` — the SVG watchman (`night`, `whistling`).
- `StickyNote` — an alert as a note; tone colours the label (urgent/bad red, good green).
- `Glyph` — one ballpoint icon per alert kind (`AlertGlyph` in `@bahria-alerts/core`).
- `Wordmark` — "Bahria Alerts" set wide, with the whistle.
- Alert wording comes from `describeEvent` in `@bahria-alerts/core`, the same code that words
  emails and push notifications.

## Navigation (signed in)

- Four places, each an icon plus a word, never an icon alone: **Today**, **Alerts**, **Attendance**,
  **Settings**. The app opens on Today.
- Phones (below 720 px): big tabs under the thumb, 60 px tall; the open tab's icon is circled in red
  pen on a highlighter dot. Big screens: the same three along the top, the open one circled.
- The signed-in screens share one layout (`src/app/(app)/layout.tsx`), so the bar and tabs never
  reload; each page settles in (`template.tsx`), and a pencil-sketch skeleton shows at once on tap
  (`loading.tsx`).
- Writing for everyone: one main button per alert, labelled with what it does ("Submit on LMS",
  "Open lecture notes", "See your attendance"); plain sentences that say what to do next.

## Alerts: buttons and opening from a notification

- An alert gets a button only when the app itself has the next step ("See your attendance",
  "Sign in again", "Open the CMS" for surveys): solid ink when it is urgent, outlined otherwise.
  (LMS links were tried and removed: the LMS signs students out, so they saved no steps.)
- "Submitted ✓" is a green teacher's stamp, from the student's own submission state.
- A tap on a notification opens `/alerts?a=<id>`: that alert scrolls into view and is swept with a
  highlighter, which fades after a few seconds. The address is tidied back to `/alerts`.

## Today

- The day as a **timeline down the ruled page**: start times on the left (condensed, tabular), a
  dashed ballpoint line with one dot per class (filled when done, a beating red dot for the class on
  now), and the class itself on the right with its room.
- The class on now is swept with the highlighter and has a thin progress bar.
- A finished class gets the teacher's stamp: green "Present ✓", red "Marked absent ✗", or a faint
  dashed "Not marked yet" with when the next check is. Under each, a quiet link with the course's
  hours left to miss.
- One handwritten line on top says the one thing to know ("Linear Algebra is on now.",
  "Classes are over for today."). After the last class, the next day's classes are listed.
- Phases update every 30 s; the data refreshes when the app comes back to the screen.

## Attendance

- One row per course on the ruled copy, most urgent first. The big condensed number is **hours left
  to miss this semester** ("+1 h over" when past the limit), coloured by state: leaf (fine), ink
  with an amber bar (a week of classes or less left), red pen with a "!" in the margin (over).
- The memorable bit: the **allowance as a school ruler**: one tick per hour they may miss, filled
  in as hours are missed (hatched red when over), the limit drawn in red pen at the end with
  "12 h allowed" handwritten above. The bars fill one after another on load.
- Under it, one plain sentence ("You can still miss 9 hours (3 classes) this semester."), then the
  raw facts: missed of allowed, attended so far, meets N hours a week (marked when estimated from
  credit hours).
- A one-line verdict in the teacher's pen at the top ("You're fine in every course. Well done.").

## Responsive

- Phones first. Below 900 px the hero becomes headline → compact scene (bubble and note left,
  watchman right) → copy → button, so the watchman is on the first screen.
- Checked at 360×740, 390×844, 412×915, 768×1024, 820×1180, 1280 and 1440 wide.
- Safe-area insets for iPhone home-screen use.

## Reviewing locally

`pnpm --filter @bahria-alerts/web dev` then `http://localhost:3000/?at=2026-11-16T16:00:00Z` shows
the page at another time (development only). A device-preview page can frame several sizes at once
(not committed).
