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

## Responsive

- Phones first. Below 900 px the hero becomes headline → compact scene (bubble and note left,
  watchman right) → copy → button, so the watchman is on the first screen.
- Checked at 360×740, 390×844, 412×915, 768×1024, 820×1180, 1280 and 1440 wide.
- Safe-area insets for iPhone home-screen use.

## Reviewing locally

`pnpm --filter @bahria-alerts/web dev` then `http://localhost:3000/?at=2026-11-16T16:00:00Z` shows
the page at another time (development only). A device-preview page can frame several sizes at once
(not committed).
