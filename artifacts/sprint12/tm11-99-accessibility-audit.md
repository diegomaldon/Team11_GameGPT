# TM11-99 · Accessibility audit of the discovery flow

Sprint 12. Covers search, results and the game detail panel on Discover, plus History and
Library, which reuse the same detail panel.

## How it was checked

1. **Automated:** axe-core 4.13.0 in Chromium against the app in fixture mode
   (`NEXT_PUBLIC_USE_FIXTURES=1`), rule tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`,
   `wcag22aa` and `best-practice`. Run once before the fixes and once after.
2. **Keyboard:** the whole flow with Tab, Shift+Tab, Enter, Space and Esc only: skip to
   content, type a search, run it, open a result, move through the panel, close it.
3. **Screen reader semantics:** the accessibility tree for every control and image on the
   flow (names, roles, landmarks, live regions).
4. **Contrast:** WCAG ratios for every text and UI token pair in `web/app/globals.css`,
   plus the worst case for text over the Spotlight key art.

## Results after the fixes

| Page | axe violations | Rules passed | Needs review |
|------|---------------:|-------------:|--------------|
| Discover | 0 | 46 | `color-contrast` (text over the hero image, see below) |
| Discover with the detail panel open | 0 | 49 | `color-contrast` (same) |
| History | 0 | 37 | none |
| Library | 0 | 46 | none |

axe can't compute contrast over a photo, so it flags text on the Spotlight as "needs
review". The Spotlight text sits on a `rgb(5 10 24 / 0.9)` panel. Even with a pure white
pixel behind it, every text colour used there stays above 4.5:1, which the
`Spotlight text stays readable over the brightest possible key art` test checks.

## What the audit found and what changed

axe reported no violations before the fixes either. The problems it can't see turned up in
the keyboard and screen reader passes.

| # | Finding | WCAG | Fix |
|---|---------|------|-----|
| 1 | Tab walked out of the open detail panel into the page behind it. Focus ended on "Previous featured game" while the panel still covered the screen. | 2.4.3 Focus Order, 2.4.11 Focus Not Obscured | `Modal` in `web/components/ui.tsx` now traps Tab. The last control wraps to the first, Shift+Tab from the first wraps to the last, and Esc still closes. Every dialog in the app gets this (detail panel, Add game, CSV import, delete account). |
| 2 | No way to skip the header and nav. A keyboard user had to Tab past 6 controls (wordmark, 4 nav links, account button) on every page. | 2.4.1 Bypass Blocks | "Skip to main content" is the first Tab stop in `AppShell`. It's hidden until focused, and `<main id="main-content" tabIndex={-1}>` takes the focus. |
| 3 | The Spotlight slide had `aria-roledescription="slide"` and a label but no role, so the label was invalid and screen readers dropped it. | 4.1.2 Name, Role, Value | `role="group"` on the slide, per the ARIA carousel pattern. It now reads as "1 of 3, slide". |

## Already in place (checked, unchanged)

- **Focus states:** a global `:focus-visible` outline in `--accent` (cream) at 2px with a
  2px offset. It contrasts at least 3:1 against every background token.
- **Search:** a labelled input, `/` to focus it (ignored while a dialog is open), Enter to
  submit, and status messages in a live region.
- **Results:** each title is a real `<button>` named "&lt;title&gt;, open details". Cover art
  has alt text and the feedback buttons have names.
- **Detail panel:** `role="dialog"`, `aria-modal`, named by the game title. It takes focus
  when it opens and returns focus to the button that opened it when it closes.
- **Spotlight:** it pauses on hover, on focus, with the Pause button and when the user asks
  for reduced motion (2.2.2). Every button has a name.
- **Images:** key art and covers have alt text with the game title. Decorative icons are
  `aria-hidden`.

## Contrast (lowest ratio per group)

| Pair | Minimum needed | Result |
|------|---------------:|--------|
| Text tokens (`--ink`, `--ink-soft`, `--ink-faint`, `--label`, `--heading`) on every ground (`--bg`, `--surface`, `--raised`, `--raised-2`) | 4.5:1 | pass, all 20 pairs |
| `--on-accent` on `--accent` / `--accent-hover` | 4.5:1 | pass |
| Focus ring `--accent` on every ground | 3:1 | pass |
| `--border-input` on `--surface` | 3:1 | pass |
| Spotlight text over the worst-case key art | 4.5:1 | pass |

The ratios are computed from `globals.css` itself, so changing a token to something that
fails turns the test red.

## Tests

`web/components/a11y.test.tsx` (35 tests):

- **Focus trap:** Tab and Shift+Tab wrap, nothing behind the dialog can be reached, Esc
  still closes. These fail with the trap removed.
- **Skip link:** it's the first Tab stop and points at `main#main-content`.
- **Spotlight:** the slide is a labelled group inside the carousel region, and every
  control has a name.
- **Token contrast:** the pairs above.
