# NaijaPages design system

Identity: **atlas at night**. Deep adire indigo, a single brass accent, cotton-ivory type, and a jade that is reserved
for actions and status. The goal is "less, but better": few colours, one display face, restrained motion, and nothing
on the page that is not earning its place.

Source of truth: `src/styles/theme.css` (tokens) and `src/styles/base.css` (base styles and utilities).

## Colour

| Family | Role | Key values |
| --- | --- | --- |
| **Ink** | Neutrals (text, borders, surfaces). Cool, indigo-tinted; replaces Tailwind `slate`. | `ink-50 #f6f7fb` … `ink-900 #121933`, `ink-950 #0a1022` |
| **Jade** | Actions, "verified", "has listings". Never used as wallpaper. Replaces `emerald`. | `jade-600 #0d7d5d` (default action), `jade-700` hover |
| **Brass** | The one accent: hover, selection, the single primary call to action per view. Replaces `amber`. | `brass-400 #dcab45`, `brass-300` hover |
| **Adire** | The map stage and surfaces floating over it. | `adire-700 #26356f`, `adire-800 #1b2757`, `adire-900 #131c42` |
| **Ivory** | Type on dark surfaces. | `ivory #f2ecdf` |

`slate`, `emerald` and `amber` are deliberately re-pointed at Ink, Jade and Brass in `@theme`, so the ~3,000 existing
usages (modals, forms, the admin console) take the new identity without being edited. In new code use `ink-*`, `jade-*`
and `brass-*`.

Contrast: `ink-400` (`#838cad`) is ≥ 3:1 on white, which is enough for icons and placeholders but not for body text.
An automated axe audit runs over every public route in both themes (see the verification notes in the project report);
any new colour pairing should be checked the same way.

## Typography

* **Display:** Fraunces (variable, `opsz` axis). Utilities: `type-display` (hero), `type-title` (section titles),
  `type-subtitle`. The optical size is pinned per utility so every display line has the same cut.
* **UI:** Plus Jakarta Sans (variable).
* Both are SIL OFL, self-hosted through `@fontsource-variable` (no third-party font requests), and were chosen after a
  glyph-by-glyph check for the Naira sign (₦) and the Yoruba, Igbo and Hausa letters that appear in business names.
* Weights are calmer than the old UI: `bold` 650, `extrabold` 700, `black` 740.
* Headings use `text-wrap: balance`, paragraphs `text-wrap: pretty`.

## Layout, shape, elevation

* **Container:** `<Container>` is the only page gutter: `max-w-[1240px]`, `px-5 sm:px-8 lg:px-10`, so edges line up
  down the whole page.
* **Breakpoints:** Tailwind defaults (`sm` 640, `md` 768, `lg` 1024, `xl` 1280). Mobile first; every grid starts at one
  column.
* **Radius:** `sm` 6 px, `md` 8, `lg` 12, `xl` 16, `2xl` 20, `3xl` 28. Buttons and pills are fully round.
* **Shadows:** indigo-tinted (`rgb(10 16 34 / …)`), never pure black, `xs` to `2xl`. Used for floating layers, not on
  every card.

## Components (`src/components/ui`)

| Component | Notes |
| --- | --- |
| `Button`, `ButtonLink` | Variants `primary`, `brass`, `jade`, `outline`, `ghost`, `glass`; sizes `sm` 36 px, `md` 44 px, `lg` 52 px. `loading` state built in. |
| `Link` | Router-aware anchor that keeps real `href`s (middle-click, copy link, crawlers all work). |
| `Container`, `PageBand`, `StageBackdrop` | Page gutter and the dark band that opens every inner page (`data-hero` lets the header sit transparent over it). |
| `SectionHeading` | Title + description + action, `tone` for light or dark sections. |
| `SelectPill`, `TogglePill` | Filter controls; toggles expose `aria-pressed`. |
| `VerifiedBadge`, `Breadcrumbs`, `EmptyState`, `Skeleton`, `BusinessThumb` | Status, wayfinding, empty/loading states, image-or-initial thumbnail. |

Surface utilities: `stage-pattern` (a faint adire "oniko" ring pattern), `glass` and `glass-light` (translucent blurred
panels), `skeleton` (shimmer).

## Motion

* Easing tokens: `--ease-out-expo` for entrances, `--ease-soft` for fades. Entrances and transitions run 0.2 to 0.35 s;
  the only long motions are the loading shimmer, the map's opening shot, and the occasional sheen across the hero's
  marketplace card.
* The 3D map's opening (about 3 s): the camera starts overhead, matching the flat poster it fades in over, and swoops
  into the three-quarter view while the states rise in a wave from Abuja, each landing with a brief brass outline, and a
  light traces the border from Lagos round the country. Afterwards it stays quietly alive: a spark runs round the border
  every 15 s, city lights at the state capitals twinkle, a ripple spreads from a capital every couple of seconds (more
  often where there are listings), the map leans gently toward the mouse, and states pop up on a soft spring when hovered
  or selected. Listings show as jade tops and a jade column of light over the capital, sized by the real count.
* Brass is the map's light (border, outlines, selection); jade still means listings. The low-power 3D map keeps the
  glowing border and city lights but none of the idle motion; the flat SVG map draws them too, with a slow twinkle.
* `prefers-reduced-motion: reduce` collapses every CSS animation and transition to an instant change and turns off
  smooth scrolling; the 3D map also skips its intro and idle motion (no spark, twinkle, ripples, sway or mouse tilt) and
  updates immediately.

## Dark mode

Keyed off the `.dark` class (`@custom-variant dark`), switched in the account menu, stored on the device, and applied
before first paint in `src/main.tsx` to avoid a flash. (The original app added the class but nothing was styled against
it, so the switch did nothing; it now works everywhere.)

## Accessibility defaults

* A visible focus ring on every interactive element (`--focus-ring`: jade on light, brass on dark surfaces).
* Skip link to `<main>`, focus returned to the opener when a dialog or the search overlay closes, focus trapped inside
  open dialogs (`useFocusTrap`), Escape closes the top-most layer only.
* Buttons are 36 / 44 / 52 px tall and icon buttons 40 px; no horizontal overflow from 360 px up.
* The 3D map has a full keyboard and screen-reader path (arrow keys, Enter, Escape, live announcements) and an
  equivalent state selector.
